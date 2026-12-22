package handler

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
	"brokerflow/transaction-go/internal/store"
)

// fakeClosing stands in for compliance-node, partner-python and property-go, and records what it was asked.
type fakeClosing struct {
	approved  bool
	open      []string
	total     int
	docsErr   error
	tasksErr  error
	soldErr   error
	docsHold  bool // DocumentsApproved waits for its context to end
	tasksHold bool // Tasks waits for its context to end
	onSold    func(offerID string)

	mu       sync.Mutex
	calls    []string
	ids      []string // transaction ids sent to compliance-node and partner-python
	soldIDs  []string
	released int // held calls that have returned
}

func (f *fakeClosing) record(call string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, call)
}

func (f *fakeClosing) Calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.calls)
}

func (f *fakeClosing) hold(ctx context.Context) error {
	<-ctx.Done()
	f.mu.Lock()
	defer f.mu.Unlock()
	f.released++
	return ctx.Err()
}

func (f *fakeClosing) DocumentsApproved(ctx context.Context, _ *common.RequestContext, transactionID string) (bool, error) {
	f.record("documents")
	f.mu.Lock()
	f.ids = append(f.ids, transactionID)
	f.mu.Unlock()
	if f.docsHold {
		return false, f.hold(ctx)
	}
	return f.approved, f.docsErr
}

func (f *fakeClosing) Tasks(ctx context.Context, _ *common.RequestContext, transactionID string) ([]string, int, error) {
	f.record("tasks")
	f.mu.Lock()
	f.ids = append(f.ids, transactionID)
	f.mu.Unlock()
	if f.tasksHold {
		return nil, 0, f.hold(ctx)
	}
	return f.open, f.total, f.tasksErr
}

func (f *fakeClosing) MarkSold(_ context.Context, _ *common.RequestContext, offerID string) error {
	f.record("sold")
	f.mu.Lock()
	f.soldIDs = append(f.soldIDs, offerID)
	f.mu.Unlock()
	if f.onSold != nil {
		f.onSold(offerID)
	}
	return f.soldErr
}

func unavailable(dep string) error {
	return &common.Unavailable{Message: dep + " did not answer", Dependency: dep}
}

// closingEnv is a transaction opened from an offer whose milestones before Closing are done.
type closingEnv struct {
	client    *transaction.TransactionServiceClient
	mem       *store.Memory
	closing   *fakeClosing
	d         *transaction.Transaction
	closingID string
}

func newClosingEnv(t *testing.T, closing *fakeClosing, fromOffer bool) closingEnv {
	t.Helper()
	ctx := context.Background()
	offers := &fakeOffers{offers: map[string]*property.OfferWithListing{offerID: acceptedOffer(offerID)}}
	mem := store.NewMemory()
	c := newServedClient(t, foldingStore{mem}, offers, closing)
	var d *transaction.Transaction
	var err error
	if fromOffer {
		var opened *transaction.OpenedTransaction
		opened, err = c.CreateTransactionFromOffer(ctx, rc("open"), openRequest(offerID, "2027-02-15"))
		if opened != nil {
			d = opened.Transaction
		}
	} else {
		d, err = c.CreateTransaction(ctx, rc("blank"), validRequest())
	}
	if err != nil {
		t.Fatal(err)
	}
	env := closingEnv{client: c, mem: mem, closing: closing}
	for _, m := range d.Milestones {
		if m.Type == transaction.MilestoneType_CLOSING {
			env.closingID = m.ID
			continue
		}
		if d, err = c.CompleteMilestone(ctx, rc("done-"+m.ID), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: m.ID}); err != nil {
			t.Fatal(err)
		}
	}
	env.d = d
	return env
}

func (e closingEnv) closeSale(requestID string) (*transaction.Transaction, error) {
	return e.client.CompleteMilestone(context.Background(), rc(requestID),
		&transaction.CompleteMilestoneRequest{TransactionId: e.d.ID, MilestoneId: e.closingID})
}

func (e closingEnv) status(t *testing.T) transaction.TransactionStatus {
	t.Helper()
	got, err := e.client.GetTransaction(context.Background(), rc("status"), e.d.ID)
	if err != nil {
		t.Fatal(err)
	}
	return got.Status
}

func TestCloseRefusals(t *testing.T) {
	tests := []struct {
		name    string
		closing *fakeClosing
		want    string
	}{
		{"documents not approved", &fakeClosing{total: 1}, "Closing needs the compliance file approved."},
		{"a task open", &fakeClosing{approved: true, open: []string{"Loan approval (First Bank)"}, total: 2},
			"Closing needs 1 partner task done: Loan approval (First Bank)."},
		{"both", &fakeClosing{open: []string{"A (X)", "B (Y)"}, total: 2},
			"Closing needs the compliance file approved and 2 partner tasks done: A (X), B (Y)."},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newClosingEnv(t, tt.closing, true)
			_, err := env.closeSale("close")
			var conflict *common.Conflict
			if !errors.As(err, &conflict) || conflict.Message != tt.want {
				t.Fatalf("err = %T %v, want Conflict %q", err, err, tt.want)
			}
			if slices.Contains(tt.closing.Calls(), "sold") {
				t.Error("the listing was marked sold for a sale that is not ready")
			}
			if env.status(t) != transaction.TransactionStatus_ACTIVE {
				t.Error("the sale closed")
			}
		})
	}
}

func TestCloseMarksSoldBeforeTheChangeIsSaved(t *testing.T) {
	closing := &fakeClosing{approved: true, open: []string{}, total: 2}
	env := newClosingEnv(t, closing, true)
	var statusWhenSold transaction.TransactionStatus
	var eventsWhenSold int
	closing.onSold = func(string) {
		statusWhenSold = env.status(t)
		eventsWhenSold = len(env.mem.AuditEvents())
	}

	got, err := env.closeSale("close")
	if err != nil {
		t.Fatal(err)
	}
	calls := closing.Calls()
	if len(calls) != 3 || calls[2] != "sold" || !slices.Contains(calls[:2], "documents") || !slices.Contains(calls[:2], "tasks") {
		t.Errorf("calls = %v, want documents and tasks, then sold", calls)
	}
	if statusWhenSold != transaction.TransactionStatus_ACTIVE || eventsWhenSold != 6 {
		t.Errorf("when the listing was marked sold: status %v, %d events (the create and five milestones, not the closing)", statusWhenSold, eventsWhenSold)
	}
	if got.Status != transaction.TransactionStatus_CLOSED || !slices.Equal(closing.soldIDs, []string{offerID}) {
		t.Errorf("status %v, sold %v", got.Status, closing.soldIDs)
	}
	// The other services are asked about the transaction as stored, whatever spelling the caller typed.
	if !slices.Equal(closing.ids, []string{env.d.ID, env.d.ID}) {
		t.Errorf("ids sent = %v, want %q twice", closing.ids, env.d.ID)
	}
	events := env.mem.AuditEvents()
	completions := 0
	for _, e := range events {
		if e.Action == "milestone.complete" && e.Details["milestoneId"] == env.closingID {
			completions++
		}
	}
	if completions != 1 {
		t.Errorf("closing recorded %d times", completions)
	}
}

// foldingStore finds a transaction whatever the case of its id, as Postgres does for a uuid column.
type foldingStore struct{ store.Store }

func (f foldingStore) GetTransaction(ctx context.Context, scope store.Scope, id string) (domain.Transaction, error) {
	return f.Store.GetTransaction(ctx, scope, strings.ToLower(id))
}

func (f foldingStore) UpdateTransaction(ctx context.Context, scope store.Scope, id string, fn func(*domain.Transaction) (*audit.Event, error)) (domain.Transaction, error) {
	return f.Store.UpdateTransaction(ctx, scope, strings.ToLower(id), fn)
}

// partner-python compares transaction ids as text, so the other services get the id as stored.
func TestCloseAsksAboutTheTransactionByItsStoredID(t *testing.T) {
	closing := &fakeClosing{approved: true, total: 1}
	env := newClosingEnv(t, closing, true)
	typed := strings.ToUpper(env.d.ID)
	if typed == env.d.ID {
		t.Fatal("test id has no letters to capitalise")
	}
	if _, err := env.client.CompleteMilestone(context.Background(), rc("close"),
		&transaction.CompleteMilestoneRequest{TransactionId: typed, MilestoneId: env.closingID}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(closing.ids, []string{env.d.ID, env.d.ID}) {
		t.Errorf("ids = %v, want %q twice", closing.ids, env.d.ID)
	}
}

func TestCloseWithoutAnOfferNeverMarksSold(t *testing.T) {
	closing := &fakeClosing{approved: true, total: 1}
	env := newClosingEnv(t, closing, false)
	got, err := env.closeSale("close")
	if err != nil || got.Status != transaction.TransactionStatus_CLOSED {
		t.Fatalf("close = %+v, %v", got, err)
	}
	if slices.Contains(closing.Calls(), "sold") {
		t.Errorf("calls = %v", closing.Calls())
	}
}

func TestMilestonesCallNobodyUnlessClosingIsNext(t *testing.T) {
	ctx := context.Background()
	closing := &fakeClosing{approved: true}
	c := newServedClient(t, store.NewMemory(), &fakeOffers{}, closing)
	d, err := c.CreateTransaction(ctx, rc("blank"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	// A milestone other than Closing.
	if _, err := c.CompleteMilestone(ctx, rc("m1"), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: d.Milestones[0].ID}); err != nil {
		t.Fatal(err)
	}
	// Closing while other milestones are open.
	var conflict *common.Conflict
	_, err = c.CompleteMilestone(ctx, rc("early"), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: d.Milestones[5].ID})
	if !errors.As(err, &conflict) {
		t.Errorf("early close: %T %v, want Conflict", err, err)
	}
	// Unknown milestone and unknown transaction.
	var notFound *common.NotFound
	if _, err = c.CompleteMilestone(ctx, rc("x"), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: "nope"}); !errors.As(err, &notFound) {
		t.Errorf("unknown milestone: %T %v", err, err)
	}
	if _, err = c.CompleteMilestone(ctx, rc("y"), &transaction.CompleteMilestoneRequest{TransactionId: "missing", MilestoneId: "nope"}); !errors.As(err, &notFound) {
		t.Errorf("unknown transaction: %T %v", err, err)
	}
	if calls := closing.Calls(); len(calls) != 0 {
		t.Errorf("calls = %v, want none", calls)
	}
}

func TestClosingAgainOrOnAnInactiveTransactionCallsNobody(t *testing.T) {
	closing := &fakeClosing{approved: true, total: 1}
	env := newClosingEnv(t, closing, true)
	if _, err := env.closeSale("close"); err != nil {
		t.Fatal(err)
	}
	before := len(closing.Calls())
	if got, err := env.closeSale("repeat"); err != nil || got.Status != transaction.TransactionStatus_CLOSED {
		t.Fatalf("repeat = %+v, %v", got, err)
	}
	if len(closing.Calls()) != before {
		t.Errorf("a repeat called %v", closing.Calls()[before:])
	}

	other := newClosingEnv(t, &fakeClosing{approved: true}, true)
	_, err := other.mem.UpdateTransaction(context.Background(), store.All, other.d.ID, func(d *domain.Transaction) (*audit.Event, error) {
		d.Status = domain.Cancelled
		return &audit.Event{}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var conflict *common.Conflict
	if _, err := other.closeSale("cancelled"); !errors.As(err, &conflict) {
		t.Errorf("cancelled: %T %v, want Conflict", err, err)
	}
	if calls := other.closing.Calls(); len(calls) != 0 {
		t.Errorf("a cancelled transaction called %v", calls)
	}
}

func TestCloseNeedsEveryServiceToAnswer(t *testing.T) {
	tests := []struct {
		name    string
		closing *fakeClosing
		sold    bool
	}{
		{"compliance-node", &fakeClosing{docsErr: unavailable("compliance-node")}, false},
		{"partner-python", &fakeClosing{approved: true, tasksErr: unavailable("partner-python")}, false},
		{"property-go", &fakeClosing{approved: true, soldErr: unavailable("property-go")}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newClosingEnv(t, tt.closing, true)
			_, err := env.closeSale("close")
			var u *common.Unavailable
			if !errors.As(err, &u) || u.Dependency != tt.name {
				t.Fatalf("err = %T %v, want Unavailable naming %s", err, err, tt.name)
			}
			if slices.Contains(tt.closing.Calls(), "sold") != tt.sold {
				t.Errorf("calls = %v", tt.closing.Calls())
			}
			if env.status(t) != transaction.TransactionStatus_ACTIVE {
				t.Error("the sale closed")
			}
			if n := len(env.mem.AuditEvents()); n != 6 {
				t.Errorf("%d events, want the 6 from before the close", n)
			}
		})
	}
}

func TestCloseAnswersConflictWhenTheListingCannotBeSold(t *testing.T) {
	for _, soldErr := range []error{&common.NotFound{Message: "offer not found"}, &common.Conflict{Message: "offer is not accepted"}} {
		env := newClosingEnv(t, &fakeClosing{approved: true, soldErr: soldErr}, true)
		_, err := env.closeSale("close")
		var conflict *common.Conflict
		if !errors.As(err, &conflict) || conflict.Message != "The listing can't be marked sold: "+messageOf(soldErr) {
			t.Errorf("%T: err = %T %v", soldErr, err, err)
		}
		if env.status(t) != transaction.TransactionStatus_ACTIVE {
			t.Error("the sale closed")
		}
	}
}

func messageOf(err error) string {
	switch e := err.(type) {
	case *common.NotFound:
		return e.Message
	case *common.Conflict:
		return e.Message
	}
	return err.Error()
}

// When one read fails the other is stopped, and the handler waits for it before it answers.
func TestCloseStopsTheOtherReadWhenOneFails(t *testing.T) {
	tests := []struct {
		name    string
		closing *fakeClosing
		dep     string
	}{
		{"documents fail", &fakeClosing{docsErr: unavailable("compliance-node"), tasksHold: true}, "compliance-node"},
		{"tasks fail", &fakeClosing{tasksErr: unavailable("partner-python"), docsHold: true}, "partner-python"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			env := newClosingEnv(t, tt.closing, true)
			_, err := env.closeSale("close")
			var u *common.Unavailable
			if !errors.As(err, &u) || u.Dependency != tt.dep {
				t.Fatalf("err = %T %v, want Unavailable naming %s", err, err, tt.dep)
			}
			tt.closing.mu.Lock()
			defer tt.closing.mu.Unlock()
			if tt.closing.released != 1 {
				t.Errorf("the other read was still running when the handler answered (released %d)", tt.closing.released)
			}
		})
	}
}

func TestGetClosingReadiness(t *testing.T) {
	ctx := context.Background()
	closing := &fakeClosing{open: []string{"Title search and commitment (Lone Star Title)"}, total: 3}
	mem := store.NewMemory()
	c := newServedClient(t, foldingStore{mem}, &fakeOffers{}, closing)
	mine, err := c.CreateTransaction(ctx, agentRC("own-1", "agent@brokerflow.example"), requestWithAgent("1 Mine St", "agent@brokerflow.example"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.CompleteMilestone(ctx, rc("m"), &transaction.CompleteMilestoneRequest{TransactionId: mine.ID, MilestoneId: mine.Milestones[0].ID}); err != nil {
		t.Fatal(err)
	}

	got, err := c.GetClosingReadiness(ctx, rc("ready-1"), mine.ID)
	if err != nil {
		t.Fatal(err)
	}
	titles := make([]string, 0, len(mine.Milestones))
	for _, m := range mine.Milestones[1:5] {
		titles = append(titles, m.Title)
	}
	if got.Ready || got.DocumentsApproved || got.TotalTasks != 3 || !slices.Equal(got.OpenMilestones, titles) ||
		!slices.Equal(got.OpenTasks, closing.open) {
		t.Errorf("readiness = %+v", got)
	}

	// An agent reads their own transaction's readiness, but not another's, and nothing is asked for it.
	agent := agentRC("own-read", "agent@brokerflow.example")
	if _, err := c.GetClosingReadiness(ctx, agent, mine.ID); err != nil {
		t.Errorf("own scope, own transaction: %v", err)
	}
	other, err := c.CreateTransaction(ctx, rc("own-2"), requestWithAgent("2 Other St", "someone@else.example"))
	if err != nil {
		t.Fatal(err)
	}
	before := len(closing.Calls())
	var notFound *common.NotFound
	if _, err := c.GetClosingReadiness(ctx, agent, other.ID); !errors.As(err, &notFound) {
		t.Errorf("own scope, other transaction: %T %v, want NotFound", err, err)
	}
	if _, err := c.GetClosingReadiness(ctx, rc("ready-2"), "missing"); !errors.As(err, &notFound) {
		t.Errorf("missing transaction: %T %v, want NotFound", err, err)
	}
	if len(closing.Calls()) != before {
		t.Errorf("a refused read called %v", closing.Calls()[before:])
	}
	// An agent cannot complete milestones; nobody is called before that is refused.
	if _, err := c.CompleteMilestone(ctx, agent, &transaction.CompleteMilestoneRequest{TransactionId: mine.ID, MilestoneId: mine.Milestones[5].ID}); !errors.As(err, &notFound) {
		t.Errorf("own scope complete: %T %v, want NotFound", err, err)
	}
	if len(closing.Calls()) != before {
		t.Errorf("own scope complete called %v", closing.Calls()[before:])
	}
}

func TestGetClosingReadinessIsReadyWhenNothingIsMissing(t *testing.T) {
	closing := &fakeClosing{approved: true, total: 2}
	env := newClosingEnv(t, closing, false)
	got, err := env.client.GetClosingReadiness(context.Background(), rc("ready"), env.d.ID)
	if err != nil || !got.Ready || !got.DocumentsApproved || len(got.OpenMilestones) != 0 || len(got.OpenTasks) != 0 || got.TotalTasks != 2 {
		t.Fatalf("readiness = %+v, %v", got, err)
	}
	if slices.Contains(closing.Calls(), "sold") {
		t.Error("reading readiness must not mark anything sold")
	}
}

func TestGetClosingReadinessNeedsEveryServiceToAnswer(t *testing.T) {
	for dep, closing := range map[string]*fakeClosing{
		"compliance-node": {docsErr: unavailable("compliance-node")},
		"partner-python":  {tasksErr: unavailable("partner-python")},
	} {
		env := newClosingEnv(t, closing, false)
		_, err := env.client.GetClosingReadiness(context.Background(), rc("ready"), env.d.ID)
		var u *common.Unavailable
		if !errors.As(err, &u) || u.Dependency != dep {
			t.Errorf("%s: err = %T %v", dep, err, err)
		}
	}
}

// racingStore runs afterLoad once, right after the first GetTransaction: another request's change landing
// between the handler's load and its locked update.
type racingStore struct {
	store.Store
	afterLoad func()
}

func (r *racingStore) GetTransaction(ctx context.Context, scope store.Scope, id string) (domain.Transaction, error) {
	d, err := r.Store.GetTransaction(ctx, scope, id)
	if r.afterLoad != nil {
		hook := r.afterLoad
		r.afterLoad = nil
		hook()
	}
	return d, err
}

// The load shows another milestone open, so no checks run; if that milestone is completed before the locked update,
// Closing must not go through unchecked.
func TestCloseRefusesWhenTheLastMilestoneCompletesMeanwhile(t *testing.T) {
	ctx := context.Background()
	closing := &fakeClosing{open: []string{"Loan approval (First Bank)"}, total: 1} // documents not approved, a task open
	mem := store.NewMemory()
	racing := &racingStore{Store: mem}
	c := newServedClient(t, racing, &fakeOffers{offers: map[string]*property.OfferWithListing{offerID: acceptedOffer(offerID)}}, closing)
	opened, err := c.CreateTransactionFromOffer(ctx, rc("open"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	d := opened.Transaction
	var closingID, lastID string
	for _, m := range d.Milestones {
		switch {
		case m.Type == transaction.MilestoneType_CLOSING:
			closingID = m.ID
		case m.Type == transaction.MilestoneType_FINAL_WALKTHROUGH:
			lastID = m.ID
		default:
			if _, err := c.CompleteMilestone(ctx, rc("done-"+m.ID), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: m.ID}); err != nil {
				t.Fatal(err)
			}
		}
	}
	racing.afterLoad = func() {
		_, err := mem.UpdateTransaction(ctx, store.All, d.ID, func(tx *domain.Transaction) (*audit.Event, error) {
			if _, err := domain.CompleteMilestone(tx, lastID, "coord-2", "", today); err != nil {
				return nil, err
			}
			return &audit.Event{Action: "milestone.complete", ResourceType: "transaction", ResourceID: tx.ID, Details: map[string]string{"milestoneId": lastID}}, nil
		})
		if err != nil {
			t.Error(err)
		}
	}
	eventsBefore := len(mem.AuditEvents())

	closeSale := func(requestID string) (*transaction.Transaction, error) {
		return c.CompleteMilestone(ctx, rc(requestID), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: closingID})
	}
	_, err = closeSale("close-1")
	var conflict *common.Conflict
	if !errors.As(err, &conflict) || conflict.Message != "The transaction changed while it was being closed. Try again." {
		t.Fatalf("err = %T %v, want the changed-meanwhile Conflict", err, err)
	}
	if calls := closing.Calls(); len(calls) != 0 {
		t.Errorf("calls = %v, want none", calls)
	}
	got, err := c.GetTransaction(ctx, rc("read"), d.ID)
	if err != nil || got.Status != transaction.TransactionStatus_ACTIVE {
		t.Fatalf("after the refusal: %+v, %v", got, err)
	}
	for _, m := range got.Milestones {
		if m.ID == closingID && m.Status != transaction.MilestoneStatus_PENDING {
			t.Error("Closing was completed")
		}
	}
	if n := len(mem.AuditEvents()); n != eventsBefore+1 { // only the other request's completion
		t.Errorf("%d events, want %d: the refused close must record nothing", n, eventsBefore+1)
	}

	// The next try, with everything ready, runs the checks, marks the listing sold and closes the sale.
	closing.approved, closing.open = true, []string{}
	closed, err := closeSale("close-2")
	if err != nil || closed.Status != transaction.TransactionStatus_CLOSED {
		t.Fatalf("second try = %+v, %v", closed, err)
	}
	if calls := closing.Calls(); len(calls) != 3 || calls[2] != "sold" || !slices.Equal(closing.soldIDs, []string{offerID}) {
		t.Errorf("calls = %v, sold %v", calls, closing.soldIDs)
	}
}
