package store

import (
	"context"
	"fmt"
	"net/url"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability"
	"brokerflow/platform/observability/testsupport"
	"brokerflow/transaction-go/migrations"
)

// TestPostgresStore runs the store contract against Postgres 16 in a Testcontainers container.
// Each subtest uses a throwaway schema in the same container.
func TestPostgresStore(t *testing.T) {
	base := testsupport.PostgresURL(t)
	ctx := context.Background()
	runStoreContract(t, func(t *testing.T) Store {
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
		return NewPostgres(pool)
	})
}
