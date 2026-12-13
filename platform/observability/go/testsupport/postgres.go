// Package testsupport starts throwaway infrastructure for tests with Testcontainers.
// It lives in its own package so service binaries never link Testcontainers.
//
// Tests need a Docker-compatible API: Podman's machine on Windows/macOS, or Docker in CI.
// Set SKIP_CONTAINER_TESTS=true to skip them instead (the coverage gate then excludes the
// files listed with --integration). CI never sets it.
package testsupport

import (
	"context"
	"os"
	"testing"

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
