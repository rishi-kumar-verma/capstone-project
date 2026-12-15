package migrations_test

import (
	"context"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"

	"brokerflow/platform/observability"
	"brokerflow/platform/observability/testsupport"
	"brokerflow/property-go/migrations"
)

func TestMigrationsCreateTheOwnedRecords(t *testing.T) {
	ctx := context.Background()
	dbURL := testsupport.NewSchema(t, testsupport.PostgresURL(t), "property")
	if err := observability.Migrate(ctx, dbURL, migrations.FS); err != nil {
		t.Fatal(err)
	}
	conn, err := pgx.Connect(ctx, dbURL)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)

	want := []string{"audit_outbox", "listings", "offers", "properties", "showings"}
	if got := testsupport.Tables(t, conn, "property"); !slices.Equal(got, want) {
		t.Fatalf("tables = %v, want %v", got, want)
	}

	var listing string
	err = conn.QueryRow(ctx, `
		WITH p AS (
			INSERT INTO properties (id, address, city, state, postal_code, property_type)
			VALUES (gen_random_uuid(), '12 Elm St', 'Austin', 'TX', '78701', 'single_family') RETURNING id)
		INSERT INTO listings (id, property_id, agent_id, agent_name, agent_email, office, seller_name, status, list_price_minor)
		SELECT gen_random_uuid(), p.id, 'a-riley', 'Riley Agent', 'agent@brokerflow.example', 'Downtown', 'Sam Seller',
			'active', 45000000 FROM p RETURNING id`).Scan(&listing)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Exec(ctx, `INSERT INTO offers (id, listing_id, buyer_name, amount_minor, status)
		VALUES (gen_random_uuid(), $1, 'Sam Buyer', 44000000, 'maybe')`, listing); err == nil {
		t.Error("an unknown offer status was accepted")
	}
	if _, err := conn.Exec(ctx, `INSERT INTO showings (id, listing_id, scheduled_at, visitor_name, status)
		VALUES (gen_random_uuid(), gen_random_uuid(), now(), 'Sam Buyer', 'scheduled')`); err == nil {
		t.Error("a showing for a missing listing was accepted")
	}
	if _, err := conn.Exec(ctx, `INSERT INTO properties (id, address, city, state, postal_code, property_type)
		VALUES (gen_random_uuid(), '1 Moat Rd', 'Austin', 'TX', '78701', 'castle')`); err == nil {
		t.Error("an unknown property type was accepted")
	}
}
