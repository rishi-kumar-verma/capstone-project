package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"brokerflow/transaction-go/internal/domain"
)

// runStoreContract exercises any Store implementation with the same expectations.
func runStoreContract(t *testing.T, newStore func(t *testing.T) Store) {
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

	t.Run("create and get round-trip", func(t *testing.T) {
		s := newStore(t)
		in := newTransaction("1 Main St", "Downtown", time.Now())
		created, existed, err := s.CreateTransaction(ctx, in, "req-1")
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
		s := newStore(t)
		first, _, err := s.CreateTransaction(ctx, newTransaction("2 Main St", "Downtown", time.Now()), "req-dup")
		if err != nil {
			t.Fatal(err)
		}
		second, existed, err := s.CreateTransaction(ctx, newTransaction("other", "other", time.Now()), "req-dup")
		if err != nil || !existed || second.ID != first.ID {
			t.Errorf("idempotency: existed=%v id=%s want %s err=%v", existed, second.ID, first.ID, err)
		}
	})

	t.Run("unknown or malformed id is not found", func(t *testing.T) {
		s := newStore(t)
		for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
			if _, err := s.GetTransaction(ctx, All, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("GetTransaction(%q) err = %v", id, err)
			}
		}
	})

	t.Run("list filters, orders newest first and pages", func(t *testing.T) {
		s := newStore(t)
		base := time.Now().Add(-time.Hour)
		for i, addr := range []string{"10 Oak Ave", "11 Oak Ave", "12 Pine Rd"} {
			if _, _, err := s.CreateTransaction(ctx, newTransaction(addr, "Uptown", base.Add(time.Duration(i)*time.Minute)), ""); err != nil {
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
		s := newStore(t)
		created, _, err := s.CreateTransaction(ctx, newTransaction("3 Main St", "Downtown", time.Now()), "")
		if err != nil {
			t.Fatal(err)
		}
		now := time.Now().UTC().Truncate(time.Microsecond)
		_, err = s.UpdateTransaction(ctx, All, created.ID, func(d *domain.Transaction) (bool, error) {
			d.Status = domain.Closed
			d.Milestones[0].Status = domain.Done
			d.Milestones[0].CompletedAt = &now
			d.Milestones[0].CompletedBy = "coord-1"
			d.Milestones[0].Evidence = "receipt"
			return true, nil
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
		s := newStore(t)
		mine, _, err := s.CreateTransaction(ctx, withAgent("5 Mine St", "agent@brokerflow.example", domain.Active), "")
		if err != nil {
			t.Fatal(err)
		}
		other, _, err := s.CreateTransaction(ctx, withAgent("6 Other St", "someone@else.example", domain.Active), "")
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
		_, err = s.UpdateTransaction(ctx, own, other.ID, func(*domain.Transaction) (bool, error) { called = true; return false, nil })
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
		s := newStore(t)
		today := time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC) // earnest money (due 2027-01-07) is at risk
		for _, d := range []domain.Transaction{
			withAgent("7 Stat St", "agent@brokerflow.example", domain.Active),
			withAgent("8 Stat St", "agent@brokerflow.example", domain.Closed),
			withAgent("9 Stat St", "someone@else.example", domain.Active),
		} {
			if _, _, err := s.CreateTransaction(ctx, d, ""); err != nil {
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
		s := newStore(t)
		created, _, _ := s.CreateTransaction(ctx, newTransaction("4 Main St", "Downtown", time.Now()), "")
		boom := errors.New("boom")
		_, err := s.UpdateTransaction(ctx, All, created.ID, func(d *domain.Transaction) (bool, error) {
			d.Status = domain.Cancelled
			return true, boom
		})
		if !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if got, _ := s.GetTransaction(ctx, All, created.ID); got.Status != domain.Active {
			t.Errorf("status changed despite error: %v", got.Status)
		}
		if _, err := s.UpdateTransaction(ctx, All, uuid.NewString(), func(*domain.Transaction) (bool, error) { return false, nil }); !errors.Is(err, ErrNotFound) {
			t.Errorf("missing transaction err = %v", err)
		}
	})
}

func TestMemoryStore(t *testing.T) {
	runStoreContract(t, func(*testing.T) Store { return NewMemory() })
}
