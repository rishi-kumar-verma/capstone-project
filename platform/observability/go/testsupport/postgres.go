// Package testsupport starts throwaway infrastructure for tests with Testcontainers.
// It lives in its own package so service binaries never link Testcontainers.
//
// Tests need a Docker-compatible API: Podman's machine on Windows/macOS, or Docker in CI.
// Set SKIP_CONTAINER_TESTS=true to skip them instead (the coverage gate then excludes the
// files listed with --integration). CI never sets it.
package testsupport

import (
	"context"
	"net/url"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
)

// PostgresImage is the image every database test runs against, matching the stack.
const PostgresImage = "docker.io/library/postgres:16-alpine"

// Ryuk, Testcontainers' reaper container, needs Docker's "bridge" network, which rootless Podman
// does not have. Each test removes its own containers on cleanup, so the reaper is off unless
// TESTCONTAINERS_RYUK_DISABLED is set explicitly (CI on Docker sets it to false).
func init() {
	if _, set := os.LookupEnv("TESTCONTAINERS_RYUK_DISABLED"); !set {
		_ = os.Setenv("TESTCONTAINERS_RYUK_DISABLED", "true")
	}
}

// SkipIfContainersDisabled skips the test when SKIP_CONTAINER_TESTS=true.
func SkipIfContainersDisabled(t testing.TB) {
	t.Helper()
	if os.Getenv("SKIP_CONTAINER_TESTS") == "true" {
		t.Skip("SKIP_CONTAINER_TESTS=true")
	}
}

// PostgresURL starts a Postgres 16 container for this test and returns a superuser URL.
// The container is removed when the test ends.
func PostgresURL(t testing.TB) string {
	t.Helper()
	SkipIfContainersDisabled(t)
	ctx := context.Background()
	container, err := postgres.Run(ctx, PostgresImage,
		postgres.WithDatabase("brokerflow"),
		postgres.WithUsername("postgres"),
		postgres.WithPassword("test"),
		postgres.BasicWaitStrategies(),
	)
	testcontainers.CleanupContainer(t, container)
	if err != nil {
		t.Fatalf("start Postgres container (is Podman running? see docs/runbook.md): %v", err)
	}
	url, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatalf("Postgres connection string: %v", err)
	}
	return url
}

// NewSchema creates schema in the Postgres at baseURL and returns a URL whose search_path is that
// schema, as a service role's default search_path is in the stack. Run the migrations against it.
func NewSchema(t testing.TB, baseURL, schema string) string {
	t.Helper()
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, baseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+pgx.Identifier{schema}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(baseURL)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	return u.String()
}

// Tables lists the tables of schema, sorted, without goose's version table.
func Tables(t testing.TB, conn *pgx.Conn, schema string) []string {
	t.Helper()
	rows, err := conn.Query(context.Background(),
		`SELECT table_name FROM information_schema.tables
		 WHERE table_schema = $1 AND table_name <> 'goose_db_version' ORDER BY table_name`, schema)
	if err != nil {
		t.Fatal(err)
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	return names
}
