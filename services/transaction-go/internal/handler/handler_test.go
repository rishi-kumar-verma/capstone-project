package handler

import (
	"context"
	"errors"
	"math"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability"
	"brokerflow/transaction-go/internal/store"
)

// fixed "today" inside the standard test transaction window (accepted 2027-01-04, closing 2027-02-15)
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

func rc(requestID string) *common.RequestContext {
	return &common.RequestContext{RequestId: requestID, UserId: "coord-1", Role: "coordinator"}
}

func validRequest() *transaction.CreateTransactionRequest {
	email := "alex@example.com"
	return &transaction.CreateTransactionRequest{
		PropertyAddress: "12 Harbour St",
		Office:          "Downtown",
		AcceptedDate:    "2027-01-04",
		ClosingDate:     "2027-02-15",
		Parties: []*transaction.Party{
			{Role: transaction.PartyRole_BUYER, Name: "Alex Buyer", Email: &email},
			{Role: transaction.PartyRole_SELLER, Name: "Sam Seller"},
		},
	}
}

// newClient serves the handler over real HTTP and returns a generated Thrift client (contract round-trip).
func newClient(t *testing.T) *transaction.TransactionServiceClient {
	return newClientWith(t, store.NewMemory())
}

func newClientWith(t *testing.T, s store.Store) *transaction.TransactionServiceClient {
	return newServedClient(t, s, &fakeOffers{}, &fakeClosing{approved: true})
}

// newServedClient serves a handler with the given store and stand-ins for the services it calls.
func newServedClient(t *testing.T, s store.Store, offers Offers, closing Closing) *transaction.TransactionServiceClient {
	t.Helper()
	opts := &observability.Options{Name: "transaction-go", Version: "test"}
	opts.Processor = transaction.NewTransactionServiceProcessor(New(s, offers, closing, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return transaction.NewTransactionServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
}

func TestHealth(t *testing.T) {
	got, err := newClient(t).Health(context.Background())
	if err != nil || got.Service != "transaction-go" || got.State != common.HealthState_OK {
		t.Fatalf("health = %+v err=%v", got, err)
	}
}

func TestCreateTransaction(t *testing.T) {
	ctx := context.Background()
	got, err := newClient(t).CreateTransaction(ctx, rc("r1"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != transaction.TransactionStatus_ACTIVE || got.CoordinatorId != "coord-1" || len(got.Milestones) != 6 {
		t.Fatalf("unexpected transaction: %+v", got)
	}
	first := got.Milestones[0]
	if first.Type != transaction.MilestoneType_EARNEST_MONEY || first.DueDate != "2027-01-07" ||
		first.Status != transaction.MilestoneStatus_PENDING || first.Health != transaction.MilestoneHealth_AT_RISK {
		t.Errorf("earnest money milestone: %+v", first)
	}
	if got.Summary.Total != 6 || got.Summary.AtRisk != 1 {
		t.Errorf("summary: %+v", got.Summary)
	}
	if got.Parties[0].GetEmail() != "alex@example.com" || got.Parties[1].Email != nil {
		t.Errorf("parties: %+v", got.Parties)
	}
}

func TestCreateTransaction_IdempotentOnRequestID(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	a, err := c.CreateTransaction(ctx, rc("same"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.CreateTransaction(ctx, rc("same"), validRequest())
	if err != nil || a.ID != b.ID {
		t.Errorf("ids %s vs %s err=%v", a.ID, b.ID, err)
	}
}

func TestCreateTransaction_Validation(t *testing.T) {
	req := validRequest()
	req.ClosingDate = "2027-01-10"
	req.Office = ""
	_, err := newClient(t).CreateTransaction(context.Background(), rc("r2"), req)
	var verr *common.ValidationError
	if !errors.As(err, &verr) {
		t.Fatalf("err = %T %v, want ValidationError", err, err)
	}
	fields := map[string]bool{}
	for _, f := range verr.Fields {
		fields[f.Field] = true
	}
	if !fields["closingDate"] || !fields["office"] {
		t.Errorf("fields = %v", verr.Fields)
	}
}

func TestGetTransaction_NotFound(t *testing.T) {
	_, err := newClient(t).GetTransaction(context.Background(), rc("r3"), "does-not-exist")
	var nf *common.NotFound
	if !errors.As(err, &nf) {
		t.Fatalf("err = %T %v, want NotFound", err, err)
	}
}

func TestCompleteMilestone(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	d, err := c.CreateTransaction(ctx, rc("r4"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	byType := map[transaction.MilestoneType]string{}
	for _, m := range d.Milestones {
		byType[m.Type] = m.ID
	}
	complete := func(typ transaction.MilestoneType) (*transaction.Transaction, error) {
		ev := "evidence for " + typ.String()
		return c.CompleteMilestone(ctx, rc("c-"+typ.String()), &transaction.CompleteMilestoneRequest{
			TransactionId: d.ID, MilestoneId: byType[typ], Evidence: &ev,
		})
	}

	_, err = complete(transaction.MilestoneType_FINANCING)
	var conflict *common.Conflict
	if !errors.As(err, &conflict) {
		t.Fatalf("financing before appraisal: err = %T %v, want Conflict", err, err)
	}

	for _, typ := range []transaction.MilestoneType{
		transaction.MilestoneType_EARNEST_MONEY, transaction.MilestoneType_INSPECTION, transaction.MilestoneType_APPRAISAL,
		transaction.MilestoneType_FINANCING, transaction.MilestoneType_FINAL_WALKTHROUGH, transaction.MilestoneType_CLOSING,
	} {
		if d, err = complete(typ); err != nil {
			t.Fatalf("complete %v: %v", typ, err)
		}
	}
	if d.Status != transaction.TransactionStatus_CLOSED || d.Summary.Done != 6 {
		t.Errorf("transaction after closing: status=%v summary=%+v", d.Status, d.Summary)
	}
	if m := d.Milestones[0]; m.Health != transaction.MilestoneHealth_COMPLETE || m.GetCompletedBy() != "coord-1" || m.GetCompletedAt() == "" {
		t.Errorf("completed milestone: %+v", m)
	}

	_, err = c.CompleteMilestone(ctx, rc("x"), &transaction.CompleteMilestoneRequest{TransactionId: d.ID, MilestoneId: "nope"})
	var nf *common.NotFound
	if !errors.As(err, &nf) {
		t.Errorf("unknown milestone: err = %T %v", err, err)
	}
	_, err = c.CompleteMilestone(ctx, rc("y"), &transaction.CompleteMilestoneRequest{TransactionId: "missing", MilestoneId: "nope"})
	if !errors.As(err, &nf) {
		t.Errorf("unknown transaction: err = %T %v", err, err)
	}
}

func TestListTransactions(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	for i, addr := range []string{"1 Oak Ave", "2 Oak Ave", "3 Pine Rd"} {
		req := validRequest()
		req.PropertyAddress = addr
		if _, err := c.CreateTransaction(ctx, rc(string(rune('a'+i))), req); err != nil {
			t.Fatal(err)
		}
	}
	q := "oak"
	page, err := c.ListTransactions(ctx, rc("l1"), &transaction.TransactionFilter{Query: &q}, &common.PageRequest{Page: 1, PageSize: 1})
	if err != nil {
		t.Fatal(err)
	}
	if page.Page.Total != 2 || len(page.Items) != 1 || page.Items[0].PropertyAddress != "2 Oak Ave" {
		t.Errorf("page = %+v items=%d", page.Page, len(page.Items))
	}
	closed := transaction.TransactionStatus_CLOSED
	page, err = c.ListTransactions(ctx, rc("l2"), &transaction.TransactionFilter{Status: &closed}, &common.PageRequest{Page: 0, PageSize: 500})
	if err != nil || page.Page.Total != 0 || page.Page.Page != 1 || page.Page.PageSize != maxPageSize {
		t.Errorf("clamped paging = %+v err=%v", page.Page, err)
	}
}

// agentRC is an agent's context with own scope, as the gateway sends it.
func agentRC(requestID, email string) *common.RequestContext {
	own := "own"
	correlation := "corr-" + requestID
	return &common.RequestContext{
		RequestId: requestID, UserId: "u-agent", Role: "agent",
		Email: &email, Scope: &own, CorrelationId: &correlation,
	}
}

// requestWithAgent is validRequest plus a buyer's agent with the given email.
func requestWithAgent(address, agentEmail string) *transaction.CreateTransactionRequest {
	req := validRequest()
	req.PropertyAddress = address
	req.Parties = append(req.Parties, &transaction.Party{Role: transaction.PartyRole_BUYER_AGENT, Name: "Riley Agent", Email: &agentEmail})
	return req
}

func TestOwnScope(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	mine, err := c.CreateTransaction(ctx, agentRC("own-1", "agent@brokerflow.example"), requestWithAgent("1 Mine St", "agent@brokerflow.example"))
	if err != nil {
		t.Fatal(err)
	}
	other, err := c.CreateTransaction(ctx, rc("own-2"), requestWithAgent("2 Other St", "someone@else.example"))
	if err != nil {
		t.Fatal(err)
	}
	agent := agentRC("own-read", "Agent@BrokerFlow.example")

	page, err := c.ListTransactions(ctx, agent, nil, nil)
	if err != nil || page.Page.Total != 1 || page.Items[0].ID != mine.ID {
		t.Fatalf("own list = %+v err=%v", page, err)
	}
	if _, err := c.GetTransaction(ctx, agent, mine.ID); err != nil {
		t.Errorf("own get of mine: %v", err)
	}
	var nf *common.NotFound
	if _, err := c.GetTransaction(ctx, agent, other.ID); !errors.As(err, &nf) {
		t.Errorf("own get of other: err = %T %v, want NotFound", err, err)
	}
	// Agents hold no milestone:complete; an own-scope call is refused even on their own transaction.
	_, err = c.CompleteMilestone(ctx, agent, &transaction.CompleteMilestoneRequest{TransactionId: mine.ID, MilestoneId: mine.Milestones[0].ID})
	if !errors.As(err, &nf) {
		t.Errorf("own complete: err = %T %v, want NotFound", err, err)
	}
	// Own scope without an email sees nothing.
	own := "own"
	page, err = c.ListTransactions(ctx, &common.RequestContext{RequestId: "x", UserId: "u", Role: "agent", Scope: &own}, nil, nil)
	if err != nil || page.Page.Total != 0 {
		t.Errorf("own scope without email: %+v err=%v", page.Page, err)
	}
	// An unknown scope value fails closed.
	odd := "everything"
	page, err = c.ListTransactions(ctx, &common.RequestContext{RequestId: "y", UserId: "u", Role: "agent", Scope: &odd}, nil, nil)
	if err != nil || page.Page.Total != 0 {
		t.Errorf("unknown scope: %+v err=%v", page.Page, err)
	}
	// An all-scope caller (no scope field) sees both.
	if page, _ := c.ListTransactions(ctx, rc("all"), nil, nil); page.Page.Total != 2 {
		t.Errorf("all scope total = %d", page.Page.Total)
	}
}

func TestCreateTransaction_ReplayOutsideScopeIsAConflict(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	if _, err := c.CreateTransaction(ctx, rc("shared-key"), requestWithAgent("3 Key St", "someone@else.example")); err != nil {
		t.Fatal(err)
	}
	// An agent reusing someone else's idempotency key must not receive that transaction.
	_, err := c.CreateTransaction(ctx, agentRC("shared-key", "agent@brokerflow.example"), requestWithAgent("4 Key St", "agent@brokerflow.example"))
	var conflict *common.Conflict
	if !errors.As(err, &conflict) {
		t.Fatalf("err = %T %v, want Conflict", err, err)
	}
}

func TestGetStats(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	for i, email := range []string{"agent@brokerflow.example", "someone@else.example"} {
		if _, err := c.CreateTransaction(ctx, rc(string(rune('s'+i))), requestWithAgent("5 Stats St", email)); err != nil {
			t.Fatal(err)
		}
	}
	all, err := c.GetStats(ctx, rc("stats-all"))
	if err != nil {
		t.Fatal(err)
	}
	if all.ByStatus[transaction.TransactionStatus_ACTIVE] != 2 || all.ByStatus[transaction.TransactionStatus_CLOSED] != 0 {
		t.Errorf("all ByStatus = %v", all.ByStatus)
	}
	// "today" is 2027-01-06: earnest money (due 2027-01-07) is at risk, the other five are on track.
	if all.MilestonesByHealth[transaction.MilestoneHealth_AT_RISK] != 2 || all.MilestonesByHealth[transaction.MilestoneHealth_ON_TRACK] != 10 {
		t.Errorf("all MilestonesByHealth = %v", all.MilestonesByHealth)
	}
	if len(all.ByStatus) != 3 || len(all.MilestonesByHealth) != 4 {
		t.Errorf("every key should be present: %v %v", all.ByStatus, all.MilestonesByHealth)
	}
	own, err := c.GetStats(ctx, agentRC("stats-own", "agent@brokerflow.example"))
	if err != nil {
		t.Fatal(err)
	}
	if own.ByStatus[transaction.TransactionStatus_ACTIVE] != 1 || own.MilestonesByHealth[transaction.MilestoneHealth_AT_RISK] != 1 {
		t.Errorf("own stats = %+v", own)
	}
}

func TestCreateTransaction_UnknownPartyRoles(t *testing.T) {
	for _, role := range []transaction.PartyRole{99, 65537} { // 65537 would wrap to 1 (buyer) as an int16
		req := validRequest()
		req.Parties = append(req.Parties, &transaction.Party{Role: role, Name: "Who"})
		_, err := newClient(t).CreateTransaction(context.Background(), rc("r-role"), req)
		var verr *common.ValidationError
		if !errors.As(err, &verr) || len(verr.Fields) != 1 || verr.Fields[0].Field != "parties[2].role" {
			t.Errorf("role %d: err = %v, want a parties[2].role field error", role, err)
		}
	}
}

func TestListTransactions_UnknownStatusMatchesNothing(t *testing.T) {
	client := newClient(t)
	if _, err := client.CreateTransaction(context.Background(), rc("r-active"), validRequest()); err != nil {
		t.Fatal(err)
	}
	for _, status := range []transaction.TransactionStatus{0, 99, 65537} { // 65537 would wrap to 1 (active) as an int16
		page, err := client.ListTransactions(context.Background(), rc("r-list"), &transaction.TransactionFilter{Status: &status}, nil)
		if err != nil || len(page.Items) != 0 || page.Page.Total != 0 {
			t.Errorf("status %d: page = %+v err = %v, want no transactions", status, page, err)
		}
	}
}

func TestCount32Saturates(t *testing.T) {
	for in, want := range map[int]int32{-1: 0, 0: 0, 42: 42, math.MaxInt32: math.MaxInt32, math.MaxInt32 + 1: math.MaxInt32} {
		if got := count32(in); got != want {
			t.Errorf("count32(%d) = %d, want %d", in, got, want)
		}
	}
}

func TestChangesRecordAuditEvents(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemory()
	client := newClientWith(t, mem)

	created, err := client.CreateTransaction(ctx, rc("r-audit"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	first := created.Milestones[0] // earnest money: no dependencies
	evidence := "Receipt 42"
	if _, err := client.CompleteMilestone(ctx, rc("r-2"), &transaction.CompleteMilestoneRequest{
		TransactionId: created.ID, MilestoneId: first.ID, Evidence: &evidence}); err != nil {
		t.Fatal(err)
	}
	closing := created.Milestones[5]
	if _, err := client.CompleteMilestone(ctx, rc("r-3"), &transaction.CompleteMilestoneRequest{
		TransactionId: created.ID, MilestoneId: closing.ID}); err == nil {
		t.Fatal("closing should wait on the other milestones")
	}

	events := mem.AuditEvents()
	if len(events) != 2 {
		t.Fatalf("events = %+v, want create and one completion (the refused one rolls back)", events)
	}
	create, complete := events[0], events[1]
	if create.Action != "transaction.create" || create.Source != "transaction-go" || create.ResourceType != "transaction" ||
		create.ResourceID != created.ID || create.ActorID != "coord-1" || create.Role != "coordinator" || create.RequestID != "r-audit" ||
		create.Details["address"] != "12 Harbour St" || create.Details["office"] != "Downtown" {
		t.Errorf("create event = %+v", create)
	}
	if complete.Action != "milestone.complete" || complete.ResourceID != created.ID || complete.Details["milestoneId"] != first.ID ||
		complete.Details["milestone"] != first.Title || complete.Details["evidence"] != "Receipt 42" || !complete.OccurredAt.Equal(today) {
		t.Errorf("complete event = %+v", complete)
	}
}
