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
		got, err := s.GetTransaction(ctx, created.ID)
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
			if _, err := s.GetTransaction(ctx, id); !errors.Is(err, ErrNotFound) {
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
		items, total, err := s.ListTransactions(ctx, Filter{Query: "oak"}, 1, 1)
		if err != nil {
			t.Fatal(err)
		}
		if total != 2 || len(items) != 1 || items[0].PropertyAddress != "11 Oak Ave" {
			t.Errorf("page 1: total=%d items=%v", total, items)
		}
		items, _, _ = s.ListTransactions(ctx, Filter{Query: "oak"}, 2, 1)
		if len(items) != 1 || items[0].PropertyAddress != "10 Oak Ave" {
			t.Errorf("page 2: %v", items)
		}
		if _, total, _ := s.ListTransactions(ctx, Filter{Status: domain.Closed}, 1, 10); total != 0 {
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
		_, err = s.UpdateTransaction(ctx, created.ID, func(d *domain.Transaction) (bool, error) {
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
		got, _ := s.GetTransaction(ctx, created.ID)
		m := got.Milestones[0]
		if got.Status != domain.Closed || m.Status != domain.Done || m.CompletedBy != "coord-1" ||
			m.Evidence != "receipt" || m.CompletedAt == nil || !m.CompletedAt.Equal(now) {
			t.Errorf("update not persisted: status=%v milestone=%+v", got.Status, m)
		}
	})

	t.Run("update propagates errors without saving", func(t *testing.T) {
		s := newStore(t)
		created, _, _ := s.CreateTransaction(ctx, newTransaction("4 Main St", "Downtown", time.Now()), "")
		boom := errors.New("boom")
		_, err := s.UpdateTransaction(ctx, created.ID, func(d *domain.Transaction) (bool, error) {
			d.Status = domain.Cancelled
			return true, boom
		})
		if !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if got, _ := s.GetTransaction(ctx, created.ID); got.Status != domain.Active {
			t.Errorf("status changed despite error: %v", got.Status)
		}
		if _, err := s.UpdateTransaction(ctx, uuid.NewString(), func(*domain.Transaction) (bool, error) { return false, nil }); !errors.Is(err, ErrNotFound) {
			t.Errorf("missing transaction err = %v", err)
		}
	})
}

func TestMemoryStore(t *testing.T) {
	runStoreContract(t, func(*testing.T) Store { return NewMemory() })
}
