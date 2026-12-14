package store

import (
	"context"
	"fmt"
	"net/url"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/platform/observability/testsupport"
	"brokerflow/transaction-go/migrations"
)

// TestPostgresStore runs the store contract against Postgres 16 in a Testcontainers container.
// Each subtest uses a throwaway schema in the same container.
func TestPostgresStore(t *testing.T) {
	base := testsupport.PostgresURL(t)
	ctx := context.Background()
	runStoreContract(t, func(t *testing.T) (Store, func() []audit.Event) {
		schema := fmt.Sprintf("transaction_test_%d", time.Now().UnixNano())
		admin, err := pgxpool.New(ctx, base)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			_, _ = admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
			admin.Close()
		})

		u, err := url.Parse(base)
		if err != nil {
			t.Fatal(err)
		}
		q := u.Query()
		q.Set("search_path", schema)
		u.RawQuery = q.Encode()
		if err := observability.Migrate(ctx, u.String(), migrations.FS); err != nil {
			t.Fatal(err)
		}
		pool, err := observability.OpenDB(ctx, u.String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		// Reads the outbox through the kit without removing anything, which also proves the migration
		// matches audit.OutboxSchema.
		events := func() []audit.Event {
			var got []audit.Event
			if _, err := (audit.PostgresOutbox{Pool: pool}).Claim(ctx, 1000, func(e []audit.Event) (audit.Result, error) {
				got = e
				return audit.Result{}, nil
			}); err != nil {
				t.Fatal(err)
			}
			return got
		}
		return NewPostgres(pool), events
	})
}
