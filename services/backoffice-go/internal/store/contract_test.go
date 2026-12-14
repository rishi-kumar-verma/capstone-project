package store

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability/audit"
)

// runStoreContract exercises any Store implementation with the same expectations.
// newStore also returns a reader for the audit events the store has recorded.
func runStoreContract(t *testing.T, newStore func(t *testing.T) (Store, func() []audit.Event)) {
	ctx := context.Background()
	caller := &common.RequestContext{RequestId: "req", UserId: "u-office", Role: "office_manager"}
	expires, _ := domain.ParseDate("2028-06-30")
	newAgent := func(email, number string, created time.Time) domain.Agent {
		return domain.Agent{
			ID: uuid.NewString(), Name: "Agent " + number, Email: email, Office: SeededOffices[0], Status: domain.Onboarding,
			License:   domain.License{State: "TX", Number: number, ExpiresOn: expires, Status: domain.Pending},
			CreatedAt: created.UTC().Truncate(time.Microsecond),
		}
	}
	eventFor := func(id, action string) audit.Event {
		return audit.New(ctx, caller, time.Now(), audit.Event{Source: "backoffice-go", Action: action, ResourceType: "agent", ResourceID: id})
	}
	create := func(t *testing.T, s Store, a domain.Agent) {
		t.Helper()
		if err := s.CreateAgent(ctx, a, eventFor(a.ID, "agent.onboard")); err != nil {
			t.Fatal(err)
		}
	}
	change := func(action string, apply func(*domain.Agent) error) func(*domain.Agent) (*audit.Event, error) {
		return func(a *domain.Agent) (*audit.Event, error) {
			if err := apply(a); err != nil {
				return nil, err
			}
			e := eventFor(a.ID, action)
			return &e, nil
		}
	}
	ids := func(agents []domain.Agent) []string {
		out := []string{}
		for _, a := range agents {
			out = append(out, a.ID)
		}
		return out
	}

	t.Run("offices are the seeded three, by name", func(t *testing.T) {
		s, _ := newStore(t)
		got, err := s.Offices(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, SeededOffices) {
			t.Errorf("offices = %+v", got)
		}
	})

	t.Run("create, get and find round-trip, with the event", func(t *testing.T) {
		s, events := newStore(t)
		a := newAgent("riley@brokerflow.example", "TX-1", time.Now())
		create(t, s, a)
		got, err := s.GetAgent(ctx, a.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Name != a.Name || got.Email != a.Email || got.Office != SeededOffices[0] || got.Status != domain.Onboarding ||
			!got.CreatedAt.Equal(a.CreatedAt) {
			t.Errorf("agent = %+v", got)
		}
		l := got.License
		if l.State != "TX" || l.Number != "TX-1" || domain.FormatDate(l.ExpiresOn) != "2028-06-30" || l.Status != domain.Pending ||
			l.DecidedAt != nil || l.DecidedBy != "" || l.RejectionReason != "" {
			t.Errorf("license = %+v", l)
		}
		found, err := s.FindAgentByEmail(ctx, "  RILEY@brokerflow.example ")
		if err != nil || found.ID != a.ID {
			t.Errorf("find by email = %+v, %v", found, err)
		}
		if e := events(); len(e) != 1 || e[0].Action != "agent.onboard" || e[0].ResourceID != a.ID {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("an email and a license number are registered once", func(t *testing.T) {
		s, events := newStore(t)
		create(t, s, newAgent("riley@brokerflow.example", "TX-1", time.Now()))
		sameEmail := newAgent("riley@brokerflow.example", "TX-2", time.Now())
		if err := s.CreateAgent(ctx, sameEmail, eventFor(sameEmail.ID, "agent.onboard")); !errors.Is(err, ErrEmailTaken) {
			t.Errorf("same email: err = %v", err)
		}
		sameLicense := newAgent("casey@brokerflow.example", "TX-1", time.Now())
		if err := s.CreateAgent(ctx, sameLicense, eventFor(sameLicense.ID, "agent.onboard")); !errors.Is(err, ErrLicenseTaken) {
			t.Errorf("same license: err = %v", err)
		}
		if len(events()) != 1 {
			t.Errorf("a refused onboarding recorded an event: %+v", events())
		}
	})

	t.Run("unknown agents are not found", func(t *testing.T) {
		s, _ := newStore(t)
		if _, err := s.GetAgent(ctx, uuid.NewString()); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown id: %v", err)
		}
		if _, err := s.GetAgent(ctx, "not-a-uuid"); !errors.Is(err, ErrNotFound) {
			t.Errorf("malformed id: %v", err)
		}
		if _, err := s.FindAgentByEmail(ctx, "nobody@brokerflow.example"); !errors.Is(err, ErrNotFound) {
			t.Errorf("unknown email: %v", err)
		}
		_, err := s.UpdateAgent(ctx, uuid.NewString(), change("license.verify", func(*domain.Agent) error { return nil }))
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("update unknown: %v", err)
		}
	})

	t.Run("list filters by status and text, newest first, in pages", func(t *testing.T) {
		s, _ := newStore(t)
		base := time.Now().Add(-time.Hour)
		a1 := newAgent("a1@brokerflow.example", "TX-11", base)
		a2 := newAgent("a2@brokerflow.example", "TX-12", base.Add(time.Minute))
		a3 := newAgent("a3@brokerflow.example", "TX-13", base.Add(2*time.Minute))
		for _, a := range []domain.Agent{a1, a2, a3} {
			create(t, s, a)
		}
		if _, err := s.UpdateAgent(ctx, a2.ID, change("license.verify", func(a *domain.Agent) error {
			return domain.Verify(a, "u-broker", time.Now())
		})); err != nil {
			t.Fatal(err)
		}
		page1, total, err := s.ListAgents(ctx, Filter{}, 1, 2)
		if err != nil || total != 3 || !slices.Equal(ids(page1), []string{a3.ID, a2.ID}) {
			t.Errorf("page 1 = %v total %d err %v", ids(page1), total, err)
		}
		page2, _, _ := s.ListAgents(ctx, Filter{}, 2, 2)
		if !slices.Equal(ids(page2), []string{a1.ID}) {
			t.Errorf("page 2 = %v", ids(page2))
		}
		active, total, _ := s.ListAgents(ctx, Filter{Status: domain.Active}, 1, 10)
		if total != 1 || !slices.Equal(ids(active), []string{a2.ID}) {
			t.Errorf("active = %v", ids(active))
		}
		byText, _, _ := s.ListAgents(ctx, Filter{Query: "A1@BROKER"}, 1, 10)
		if !slices.Equal(ids(byText), []string{a1.ID}) {
			t.Errorf("by text = %v", ids(byText))
		}
	})

	t.Run("an update saves the change and its event together", func(t *testing.T) {
		s, events := newStore(t)
		a := newAgent("riley@brokerflow.example", "TX-1", time.Now())
		create(t, s, a)
		updated, err := s.UpdateAgent(ctx, a.ID, change("license.reject", func(a *domain.Agent) error {
			return domain.Reject(a, "u-broker", "Number does not match", time.Now())
		}))
		if err != nil || updated.License.Status != domain.Rejected {
			t.Fatalf("update = %+v, %v", updated, err)
		}
		got, _ := s.GetAgent(ctx, a.ID)
		if got.License.Status != domain.Rejected || got.License.DecidedBy != "u-broker" || got.License.DecidedAt == nil ||
			got.License.RejectionReason != "Number does not match" {
			t.Errorf("license = %+v", got.License)
		}
		if e := events(); len(e) != 2 || e[1].Action != "license.reject" {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("an update that fails or changes nothing saves nothing", func(t *testing.T) {
		s, events := newStore(t)
		a := newAgent("riley@brokerflow.example", "TX-1", time.Now())
		create(t, s, a)
		boom := errors.New("boom")
		if _, err := s.UpdateAgent(ctx, a.ID, func(a *domain.Agent) (*audit.Event, error) {
			a.Status = domain.Active
			return nil, boom
		}); !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if _, err := s.UpdateAgent(ctx, a.ID, func(a *domain.Agent) (*audit.Event, error) {
			a.Status = domain.Active
			return nil, nil
		}); err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetAgent(ctx, a.ID)
		if got.Status != domain.Onboarding || len(events()) != 1 {
			t.Errorf("status = %s, events = %d", got.Status, len(events()))
		}
	})

	t.Run("correcting to a registered license is refused", func(t *testing.T) {
		s, _ := newStore(t)
		a := newAgent("a@brokerflow.example", "TX-21", time.Now())
		b := newAgent("b@brokerflow.example", "TX-22", time.Now())
		create(t, s, a)
		create(t, s, b)
		if _, err := s.UpdateAgent(ctx, b.ID, change("license.reject", func(b *domain.Agent) error {
			return domain.Reject(b, "u-broker", "wrong", time.Now())
		})); err != nil {
			t.Fatal(err)
		}
		_, err := s.UpdateAgent(ctx, b.ID, change("license.update", func(b *domain.Agent) error {
			return domain.Correct(b, domain.License{State: "TX", Number: "TX-21", ExpiresOn: expires})
		}))
		if !errors.Is(err, ErrLicenseTaken) {
			t.Errorf("err = %v", err)
		}
		got, _ := s.GetAgent(ctx, b.ID)
		if got.License.Number != "TX-22" || got.License.Status != domain.Rejected {
			t.Errorf("license = %+v", got.License)
		}
	})
}
