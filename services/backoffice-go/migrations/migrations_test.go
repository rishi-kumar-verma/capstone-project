package migrations_test

import (
	"context"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"

	"brokerflow/backoffice-go/migrations"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/testsupport"
)

func TestMigrationsCreateTheOwnedRecords(t *testing.T) {
	ctx := context.Background()
	dbURL := testsupport.NewSchema(t, testsupport.PostgresURL(t), "backoffice")
	if err := observability.Migrate(ctx, dbURL, migrations.FS); err != nil {
		t.Fatal(err)
	}
	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)

	want := []string{"agents", "audit_outbox", "licenses", "offices", "teams"}
	if got := testsupport.Tables(t, conn, "backoffice"); !slices.Equal(got, want) {
		t.Fatalf("tables = %v, want %v", got, want)
	}

	var agent string
	err = conn.QueryRow(ctx, `
		WITH o AS (INSERT INTO offices (id, name, region) VALUES (gen_random_uuid(), 'Austin Downtown', 'TX') RETURNING id)
		INSERT INTO agents (id, email, full_name, office_id, status)
		SELECT gen_random_uuid(), 'riley@brokerflow.example', 'Riley Agent', o.id, 'active' FROM o RETURNING id`).Scan(&agent)
	if err != nil {
		t.Fatal(err)
	}
	license := `INSERT INTO licenses (id, agent_id, state, number, expires_on, verification)
		VALUES (gen_random_uuid(), $1, 'TX', '0612345', '2027-06-30', $2)`
	if _, err := conn.Exec(ctx, license, agent, "verified"); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, license, agent, "verified"); err == nil {
		t.Error("a second license with the same state and number was accepted")
	}
	if _, err := conn.Exec(ctx, `INSERT INTO agents (id, email, full_name, status)
		VALUES (gen_random_uuid(), 'x@brokerflow.example', 'X', 'retired')`); err == nil {
		t.Error("an unknown agent status was accepted")
	}
	var offices []string
	rows, err := conn.Query(ctx, `SELECT name FROM offices WHERE id::text LIKE '00000000-0000-4000-8000-%' ORDER BY name`)
	if err != nil {
		t.Fatal(err)
	}
	if offices, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(offices, []string{"Downtown", "Uptown", "Waterfront"}) {
		t.Errorf("seeded offices = %v", offices)
	}
	if _, err := conn.Exec(ctx, `UPDATE licenses SET decided_by = 'u-broker', decided_at = now(), rejection_reason = 'x'`); err != nil {
		t.Errorf("license decision columns: %v", err)
	}
}
