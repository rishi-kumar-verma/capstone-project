package store

import (
	"context"
	"fmt"
	"testing"
	"time"

	"brokerflow/backoffice-go/migrations"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/platform/observability/testsupport"
)

// TestPostgresStore runs the store contract against Postgres 16 in a Testcontainers container.
// Each subtest migrates a throwaway schema in the same container.
func TestPostgresStore(t *testing.T) {
	base := testsupport.PostgresURL(t)
	ctx := context.Background()
	runStoreContract(t, func(t *testing.T) (Store, func() []audit.Event) {
		url := testsupport.NewSchema(t, base, fmt.Sprintf("backoffice_test_%d", time.Now().UnixNano()))
		if err := observability.Migrate(ctx, url, migrations.FS); err != nil {
			t.Fatal(err)
		}
		pool, err := observability.OpenDB(ctx, url)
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
