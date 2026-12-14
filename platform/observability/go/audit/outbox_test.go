package audit

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability/testsupport"
)

var base = time.Date(2027, 1, 5, 10, 0, 0, 123456000, time.UTC)

func sample(i int) Event {
	return Event{
		ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i), OccurredAt: base.Add(time.Duration(i) * time.Second),
		Source: "transaction-go", ActorID: "u-coordinator", Role: "coordinator", Action: "milestone.complete",
		ResourceType: "transaction", ResourceID: "t-1", Outcome: Success, Details: map[string]string{"milestone": "Appraisal"},
		RequestID: "req-1", CorrelationID: "corr-1", TraceID: "0af7651916cd43dd8448eb211c80319c",
	}
}

func record(t *testing.T, o PostgresOutbox, events ...Event) {
	t.Helper()
	err := pgx.BeginFunc(context.Background(), o.Pool, func(tx pgx.Tx) error {
		for _, e := range events {
			if err := Record(context.Background(), tx, e); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func counts(t *testing.T, o PostgresOutbox) [2]int64 {
	t.Helper()
	pending, failed, err := o.Counts(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return [2]int64{pending, failed}
}

// TestPostgresOutbox runs against one Postgres 16 container; each subtest gets its own schema.
func TestPostgresOutbox(t *testing.T) {
	postgresURL := testsupport.PostgresURL(t)
	newOutbox := func(t *testing.T) PostgresOutbox {
		t.Helper()
		schemaURL := testsupport.NewSchema(t, postgresURL, fmt.Sprintf("audit_test_%d", time.Now().UnixNano()))
		pool, err := pgxpool.New(context.Background(), schemaURL)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		if _, err := pool.Exec(context.Background(), OutboxSchema); err != nil {
			t.Fatal(err)
		}
		return PostgresOutbox{Pool: pool}
	}

	t.Run("record and claim round-trip", func(t *testing.T) {
		o := newOutbox(t)
		// No role, resource id, details or ids: they come back empty, and details as an empty map.
		plain := Event{ID: "00000000-0000-4000-8000-000000000009", OccurredAt: base.Add(time.Hour), Source: "transaction-go",
			ActorID: "u-agent", Action: "transaction.create", ResourceType: "transaction", Outcome: Success}
		record(t, o, sample(1), plain)
		plain.Details = map[string]string{}

		var got []Event
		sent, err := o.Claim(context.Background(), 10, func(events []Event) (Result, error) {
			got = events
			return Result{Sent: []string{events[0].ID, events[1].ID}}, nil
		})
		if err != nil || sent != 2 {
			t.Fatalf("claim: sent=%d err=%v", sent, err)
		}
		if !reflect.DeepEqual(got, []Event{sample(1), plain}) {
			t.Errorf("claimed %+v", got)
		}
		if c := counts(t, o); c != [2]int64{0, 0} {
			t.Errorf("counts after sending = %v", c)
		}
	})

	t.Run("record rolls back with its change", func(t *testing.T) {
		o := newOutbox(t)
		boom := errors.New("change failed")
		err := pgx.BeginFunc(context.Background(), o.Pool, func(tx pgx.Tx) error {
			if err := Record(context.Background(), tx, sample(1)); err != nil {
				return err
			}
			return boom
		})
		if !errors.Is(err, boom) {
			t.Fatalf("err = %v", err)
		}
		if c := counts(t, o); c != [2]int64{0, 0} {
			t.Errorf("counts = %v, want nothing recorded", c)
		}
	})

	t.Run("record refuses the same event twice", func(t *testing.T) {
		o := newOutbox(t)
		record(t, o, sample(1))
		err := pgx.BeginFunc(context.Background(), o.Pool, func(tx pgx.Tx) error {
			return Record(context.Background(), tx, sample(1))
		})
		if err == nil || !strings.Contains(err.Error(), "record audit event") {
			t.Fatalf("err = %v, want a wrapped duplicate-key error", err)
		}
		if c := counts(t, o); c != [2]int64{1, 0} {
			t.Errorf("counts = %v", c)
		}
	})

	t.Run("claim keeps events when sending fails", func(t *testing.T) {
		o := newOutbox(t)
		record(t, o, sample(1))
		down := errors.New("compliance-node unreachable")
		if _, err := o.Claim(context.Background(), 10, func([]Event) (Result, error) { return Result{}, down }); !errors.Is(err, down) {
			t.Fatalf("err = %v", err)
		}
		if c := counts(t, o); c != [2]int64{1, 0} {
			t.Errorf("counts = %v", c)
		}
	})

	t.Run("claim marks failed events and never claims them again", func(t *testing.T) {
		o := newOutbox(t)
		record(t, o, sample(1), sample(2))
		_, err := o.Claim(context.Background(), 10, func(events []Event) (Result, error) {
			return Result{Sent: []string{events[0].ID}, Failed: map[string]string{events[1].ID: "events[0].action: Must look like resource.verb"}}, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		if c := counts(t, o); c != [2]int64{0, 1} {
			t.Errorf("counts = %v", c)
		}
		var reason string
		if err := o.Pool.QueryRow(context.Background(), "SELECT error FROM audit_outbox WHERE failed_at IS NOT NULL").Scan(&reason); err != nil {
			t.Fatal(err)
		}
		if reason != "events[0].action: Must look like resource.verb" {
			t.Errorf("error column = %q", reason)
		}
		called := false
		if _, err := o.Claim(context.Background(), 10, func([]Event) (Result, error) { called = true; return Result{}, nil }); err != nil || called {
			t.Errorf("a failed event was claimed again (called=%v err=%v)", called, err)
		}
	})

	t.Run("claim takes the oldest first, up to the limit", func(t *testing.T) {
		o := newOutbox(t)
		record(t, o, sample(3), sample(1), sample(2))
		var ids []string
		if _, err := o.Claim(context.Background(), 2, func(events []Event) (Result, error) {
			for _, e := range events {
				ids = append(ids, e.ID)
			}
			return Result{}, nil
		}); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(ids, []string{sample(1).ID, sample(2).ID}) {
			t.Errorf("claimed %v", ids)
		}
	})

	t.Run("two claims never share events", func(t *testing.T) {
		o := newOutbox(t)
		record(t, o, sample(1), sample(2), sample(3), sample(4))
		started, release := make(chan []string), make(chan struct{})
		done := make(chan error)
		go func() {
			_, err := o.Claim(context.Background(), 2, func(events []Event) (Result, error) {
				ids := []string{events[0].ID, events[1].ID}
				started <- ids
				<-release
				return Result{Sent: ids}, nil
			})
			done <- err
		}()
		first := <-started

		var second []string
		if _, err := o.Claim(context.Background(), 10, func(events []Event) (Result, error) {
			for _, e := range events {
				second = append(second, e.ID)
			}
			return Result{Sent: second}, nil
		}); err != nil {
			t.Fatal(err)
		}
		close(release)
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		for _, id := range second {
			if slices.Contains(first, id) {
				t.Fatalf("both relays claimed %s (first %v, second %v)", id, first, second)
			}
		}
		if len(second) != 2 {
			t.Errorf("second relay claimed %v, want the other two", second)
		}
		if c := counts(t, o); c != [2]int64{0, 0} {
			t.Errorf("counts = %v", c)
		}
	})
}
