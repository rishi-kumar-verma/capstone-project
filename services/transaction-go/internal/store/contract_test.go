package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
)

// runStoreContract exercises any Store implementation with the same expectations.
// newStore also returns a reader for the audit events the store has recorded.
func runStoreContract(t *testing.T, newStore func(t *testing.T) (Store, func() []audit.Event)) {
	ctx := context.Background()

	newTransaction := func(address, office string, created time.Time) domain.Transaction {
		accepted, _ := domain.ParseDate("2027-01-04")
		closing, _ := domain.ParseDate("2027-02-15")
		d := domain.Transaction{
			ID: uuid.NewString(), PropertyAddress: address, Office: office, CoordinatorID: "coord-1",
			Accepted: accepted, Closing: closing, Status: domain.Active, CreatedAt: created.UTC().Truncate(time.Microsecond),
			Parties: []domain.Party{
				{Role: domain.Buyer, Name: "Alex", Email: "alex@example.com"},
				{Role: domain.Seller, Name: "Sam", Organization: "Sam Co"},
			},
		}
		for _, s := range domain.BuildMilestones(accepted, closing) {
			d.Milestones = append(d.Milestones, domain.Milestone{
				ID: uuid.NewString(), Type: s.Type, Title: s.Title, Due: s.Due, OwnerRole: s.OwnerRole,
				Status: domain.Pending, DependsOn: s.DependsOn,
			})
		}
		return d
	}

	caller := &common.RequestContext{RequestId: "req", UserId: "coord-1", Role: "coordinator"}
	createdEvent := func(d domain.Transaction) audit.Event {
		return audit.New(ctx, caller, time.Now(), audit.Event{Source: "transaction-go", Action: "transaction.create",
			ResourceType: "transaction", ResourceID: d.ID})
	}
	changedEvent := func(d *domain.Transaction) *audit.Event {
		e := audit.New(ctx, caller, time.Now(), audit.Event{Source: "transaction-go", Action: "milestone.complete",
			ResourceType: "transaction", ResourceID: d.ID})
		return &e
	}

	t.Run("create and get round-trip", func(t *testing.T) {
		s, _ := newStore(t)
		in := newTransaction("1 Main St", "Downtown", time.Now())
		created, existed, err := s.CreateTransaction(ctx, in, "req-1", createdEvent(in))
		if err != nil || existed {
			t.Fatalf("create: existed=%v err=%v", existed, err)
		}
		got, err := s.GetTransaction(ctx, All, created.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.PropertyAddress != "1 Main St" || len(got.Parties) != 2 || len(got.Milestones) != 6 {
			t.Errorf("round-trip mismatch: %+v", got)
		}
		if got.Parties[1].Organization != "Sam Co" || got.Parties[0].Email != "alex@example.com" {
			t.Errorf("parties mismatch: %+v", got.Parties)
		}
		if len(got.Milestones[5].DependsOn) != 5 || domain.FormatDate(got.Milestones[5].Due) != "2027-02-15" {
			t.Errorf("closing milestone mismatch: %+v", got.Milestones[5])
		}
	})

	t.Run("same request id returns the original transaction", func(t *testing.T) {
		s, _ := newStore(t)
		in := newTransaction("2 Main St", "Downtown", time.Now())
		first, _, err := s.CreateTransaction(ctx, in, "req-dup", createdEvent(in))
		if err != nil {
			t.Fatal(err)
		}
		other := newTransaction("other", "other", time.Now())
		second, existed, err := s.CreateTransaction(ctx, other, "req-dup", createdEvent(other))
		if err != nil || !existed || second.ID != first.ID {
			t.Errorf("idempotency: existed=%v id=%s want %s err=%v", existed, second.ID, first.ID, err)
		}
	})

	t.Run("unknown or malformed id is not found", func(t *testing.T) {
		s, _ := newStore(t)
		for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
			if _, err := s.GetTransaction(ctx, All, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("GetTransaction(%q) err = %v", id, err)
			}
		}
	})

	t.Run("list filters, orders newest first and pages", func(t *testing.T) {
		s, _ := newStore(t)
		base := time.Now().Add(-time.Hour)
		for i, addr := range []string{"10 Oak Ave", "11 Oak Ave", "12 Pine Rd"} {
			in := newTransaction(addr, "Uptown", base.Add(time.Duration(i)*time.Minute))
			if _, _, err := s.CreateTransaction(ctx, in, "", createdEvent(in)); err != nil {
				t.Fatal(err)
			}
		}
		items, total, err := s.ListTransactions(ctx, All, Filter{Query: "oak"}, 1, 1)
		if err != nil {
			t.Fatal(err)
		}
		if total != 2 || len(items) != 1 || items[0].PropertyAddress != "11 Oak Ave" {
			t.Errorf("page 1: total=%d items=%v", total, items)
		}
		items, _, _ = s.ListTransactions(ctx, All, Filter{Query: "oak"}, 2, 1)
		if len(items) != 1 || items[0].PropertyAddress != "10 Oak Ave" {
			t.Errorf("page 2: %v", items)
		}
		if _, total, _ := s.ListTransactions(ctx, All, Filter{Status: domain.Closed}, 1, 10); total != 0 {
			t.Errorf("closed total = %d", total)
		}
	})

	t.Run("update persists milestone completion and transaction status", func(t *testing.T) {
		s, _ := newStore(t)
		in := newTransaction("3 Main St", "Downtown", time.Now())
		created, _, err := s.CreateTransaction(ctx, in, "", createdEvent(in))
		if err != nil {
			t.Fatal(err)
		}
		now := time.Now().UTC().Truncate(time.Microsecond)
		_, err = s.UpdateTransaction(ctx, All, created.ID, func(d *domain.Transaction) (*audit.Event, error) {
			d.Status = domain.Closed
			d.Milestones[0].Status = domain.Done
			d.Milestones[0].CompletedAt = &now
			d.Milestones[0].CompletedBy = "coord-1"
			d.Milestones[0].Evidence = "receipt"
			return changedEvent(d), nil
		})
		if err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetTransaction(ctx, All, created.ID)
		m := got.Milestones[0]
		if got.Status != domain.Closed || m.Status != domain.Done || m.CompletedBy != "coord-1" ||
			m.Evidence != "receipt" || m.CompletedAt == nil || !m.CompletedAt.Equal(now) {
			t.Errorf("update not persisted: status=%v milestone=%+v", got.Status, m)
		}
	})

	withAgent := func(address, agentEmail string, status domain.TransactionStatus) domain.Transaction {
		d := newTransaction(address, "Uptown", time.Now())
		d.Status = status
		d.Parties = append(d.Parties, domain.Party{Role: domain.BuyerAgent, Name: "Agent", Email: agentEmail})
		return d
	}

	t.Run("own scope sees only transactions where the caller is an agent", func(t *testing.T) {
		s, _ := newStore(t)
		mineIn := withAgent("5 Mine St", "agent@brokerflow.example", domain.Active)
		mine, _, err := s.CreateTransaction(ctx, mineIn, "", createdEvent(mineIn))
		if err != nil {
			t.Fatal(err)
		}
		otherIn := withAgent("6 Other St", "someone@else.example", domain.Active)
		other, _, err := s.CreateTransaction(ctx, otherIn, "", createdEvent(otherIn))
		if err != nil {
			t.Fatal(err)
		}
		// A party who is not an agent does not count: the buyer in newTransaction has alex@example.com.
		own := Scope{Own: true, Email: "Agent@BrokerFlow.example"}

		items, total, err := s.ListTransactions(ctx, own, Filter{}, 1, 20)
		if err != nil {
			t.Fatal(err)
		}
		if total != 1 || len(items) != 1 || items[0].ID != mine.ID {
			t.Fatalf("own list: total=%d items=%v", total, items)
		}
		if _, err := s.GetTransaction(ctx, own, mine.ID); err != nil {
			t.Errorf("own get of mine: %v", err)
		}
		// Not "forbidden": a record outside the scope is reported as missing, so its existence is not revealed.
		if _, err := s.GetTransaction(ctx, own, other.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("own get of other: err = %v", err)
		}
		called := false
		_, err = s.UpdateTransaction(ctx, own, other.ID, func(*domain.Transaction) (*audit.Event, error) { called = true; return nil, nil })
		if !errors.Is(err, ErrNotFound) || called {
			t.Errorf("own update of other: err=%v called=%v", err, called)
		}
		if _, total, _ := s.ListTransactions(ctx, Scope{Own: true, Email: "alex@example.com"}, Filter{}, 1, 20); total != 0 {
			t.Errorf("a non-agent party must not match: total=%d", total)
		}
		if _, total, _ := s.ListTransactions(ctx, Scope{Own: true}, Filter{}, 1, 20); total != 0 {
			t.Errorf("own scope without an email must match nothing: total=%d", total)
		}
		if _, total, _ := s.ListTransactions(ctx, All, Filter{}, 1, 20); total != 2 {
			t.Errorf("all scope: total=%d", total)
		}
	})

	t.Run("stats count statuses and active milestone health within the scope", func(t *testing.T) {
		s, _ := newStore(t)
		today := time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC) // earnest money (due 2027-01-07) is at risk
		for _, d := range []domain.Transaction{
			withAgent("7 Stat St", "agent@brokerflow.example", domain.Active),
			withAgent("8 Stat St", "agent@brokerflow.example", domain.Closed),
			withAgent("9 Stat St", "someone@else.example", domain.Active),
		} {
			if _, _, err := s.CreateTransaction(ctx, d, "", createdEvent(d)); err != nil {
				t.Fatal(err)
			}
		}
		all, err := s.Stats(ctx, All, today)
		if err != nil {
			t.Fatal(err)
		}
		if all.ByStatus[domain.Active] != 2 || all.ByStatus[domain.Closed] != 1 || all.ByStatus[domain.Cancelled] != 0 {
			t.Errorf("all ByStatus = %v", all.ByStatus)
		}
		// Two active transactions with six milestones each: one at risk and five on track per transaction.
		if all.ByHealth[domain.AtRisk] != 2 || all.ByHealth[domain.OnTrack] != 10 || all.ByHealth[domain.Overdue] != 0 {
			t.Errorf("all ByHealth = %v", all.ByHealth)
		}
		own, err := s.Stats(ctx, Scope{Own: true, Email: "agent@brokerflow.example"}, today)
		if err != nil {
			t.Fatal(err)
		}
		if own.ByStatus[domain.Active] != 1 || own.ByStatus[domain.Closed] != 1 || own.ByHealth[domain.AtRisk] != 1 || own.ByHealth[domain.OnTrack] != 5 {
			t.Errorf("own stats = %+v", own)
		}
	})

	t.Run("update propagates errors without saving", func(t *testing.T) {
		s, _ := newStore(t)
		in := newTransaction("4 Main St", "Downtown", time.Now())
		created, _, _ := s.CreateTransaction(ctx, in, "", createdEvent(in))
		boom := errors.New("boom")
		_, err := s.UpdateTransaction(ctx, All, created.ID, func(d *domain.Transaction) (*audit.Event, error) {
			d.Status = domain.Cancelled
			return changedEvent(d), boom
		})
		if !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if got, _ := s.GetTransaction(ctx, All, created.ID); got.Status != domain.Active {
			t.Errorf("status changed despite error: %v", got.Status)
		}
		if _, err := s.UpdateTransaction(ctx, All, uuid.NewString(), func(*domain.Transaction) (*audit.Event, error) { return nil, nil }); !errors.Is(err, ErrNotFound) {
			t.Errorf("missing transaction err = %v", err)
		}
	})

	t.Run("create records its audit event with the new row", func(t *testing.T) {
		s, events := newStore(t)
		in := newTransaction("7 Audit St", "Downtown", time.Now())
		if _, _, err := s.CreateTransaction(ctx, in, "req-audit", createdEvent(in)); err != nil {
			t.Fatal(err)
		}
		got := events()
		if len(got) != 1 || got[0].Action != "transaction.create" || got[0].ResourceID != in.ID || got[0].ActorID != "coord-1" {
			t.Fatalf("events = %+v", got)
		}
	})

	t.Run("a repeated request id records no second event", func(t *testing.T) {
		s, events := newStore(t)
		first := newTransaction("8 Audit St", "Downtown", time.Now())
		again := newTransaction("8 Audit St", "Downtown", time.Now())
		for _, in := range []domain.Transaction{first, again} {
			if _, _, err := s.CreateTransaction(ctx, in, "req-same", createdEvent(in)); err != nil {
				t.Fatal(err)
			}
		}
		if got := events(); len(got) != 1 || got[0].ResourceID != first.ID {
			t.Fatalf("events = %+v", got)
		}
	})

	t.Run("update records the event fn returns, and none when nothing changes or fn fails", func(t *testing.T) {
		s, events := newStore(t)
		in := newTransaction("9 Audit St", "Downtown", time.Now())
		if _, _, err := s.CreateTransaction(ctx, in, "", createdEvent(in)); err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateTransaction(ctx, All, in.ID, func(d *domain.Transaction) (*audit.Event, error) {
			d.Milestones[0].Status = domain.Done
			return changedEvent(d), nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateTransaction(ctx, All, in.ID, func(*domain.Transaction) (*audit.Event, error) { return nil, nil }); err != nil {
			t.Fatal(err)
		}
		boom := errors.New("dependencies open")
		if _, err := s.UpdateTransaction(ctx, All, in.ID, func(d *domain.Transaction) (*audit.Event, error) {
			return changedEvent(d), boom
		}); !errors.Is(err, boom) {
			t.Fatalf("err = %v", err)
		}
		got := events()
		if len(got) != 2 || got[1].Action != "milestone.complete" {
			t.Fatalf("events = %+v", got)
		}
	})

	t.Run("one transaction per offer", func(t *testing.T) {
		s, events := newStore(t)
		offerID, otherOffer := uuid.NewString(), uuid.NewString()
		first := newTransaction("12 Harbour St, Austin, TX 78701", "Downtown", time.Now())
		first.OfferID = offerID
		if _, existed, err := s.CreateTransaction(ctx, first, "req-offer-1", createdEvent(first)); err != nil || existed {
			t.Fatalf("first open: existed=%v err=%v", existed, err)
		}
		second := newTransaction("12 Harbour St, Austin, TX 78701", "Downtown", time.Now())
		second.OfferID = offerID
		got, existed, err := s.CreateTransaction(ctx, second, "req-offer-2", createdEvent(second))
		if err != nil || !existed || got.ID != first.ID || got.OfferID != offerID {
			t.Fatalf("second open = %s existed=%v err=%v", got.ID, existed, err)
		}
		if len(events()) != 1 {
			t.Errorf("the second open recorded an event: %d events", len(events()))
		}
		if read, err := s.GetTransaction(ctx, All, first.ID); err != nil || read.OfferID != offerID {
			t.Errorf("get = %+v, %v", read.OfferID, err)
		}
		if found, err := s.TransactionForOffer(ctx, offerID); err != nil || found.ID != first.ID {
			t.Errorf("for offer = %s, %v", found.ID, err)
		}
		if _, err := s.TransactionForOffer(ctx, otherOffer); !errors.Is(err, ErrNotFound) {
			t.Errorf("an offer without a transaction: %v", err)
		}
		blank := newTransaction("1 Main St", "Downtown", time.Now())
		if created, _, err := s.CreateTransaction(ctx, blank, "req-blank", createdEvent(blank)); err != nil || created.OfferID != "" {
			t.Errorf("blank-form transaction: offer %q, %v", created.OfferID, err)
		}
		found, err := s.TransactionsForOffers(ctx, []string{offerID, otherOffer})
		if err != nil || len(found) != 1 || found[offerID] != first.ID {
			t.Errorf("for offers = %v, %v", found, err)
		}
		if none, err := s.TransactionsForOffers(ctx, nil); err != nil || len(none) != 0 {
			t.Errorf("no offers = %v, %v", none, err)
		}
	})
}

func TestMemoryStore(t *testing.T) {
	runStoreContract(t, func(*testing.T) (Store, func() []audit.Event) {
		m := NewMemory()
		return m, m.AuditEvents
	})
}
