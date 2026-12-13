// Command backoffice-go serves BackofficeService (Thrift over HTTP).
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"brokerflow/backoffice-go/internal/handler"
	"brokerflow/backoffice-go/migrations"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/platform/observability"
)

const serviceName = "backoffice-go"

func main() {
	port := observability.EnvInt("PORT", 9105)
	observability.RunHealthcheckIfRequested(port)

	version := observability.EnvString("SERVICE_VERSION", "dev")
	log := observability.NewLogger(serviceName, version)
	stopTelemetry := observability.StartTelemetry(context.Background(), serviceName, version)
	defer stopTelemetry()

	if err := run(port, version, log); err != nil {
		log.Error("service stopped", slog.String("error", err.Error()))
		os.Exit(1)
	}
}

func run(port int, version string, log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dbURL := os.Getenv("DATABASE_URL")
	if err := observability.WaitForDB(ctx, dbURL, 60*time.Second); err != nil {
		return err
	}
	if err := observability.Migrate(ctx, dbURL, migrations.FS); err != nil {
		return err
	}
	pool, err := observability.OpenDB(ctx, dbURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	opts := &observability.Options{
		Name:    serviceName,
		Version: version,
		Port:    port,
		Logger:  log,
		Ready:   func(ctx context.Context) error { return pool.Ping(ctx) },
	}
	opts.Processor = backoffice.NewBackofficeServiceProcessor(handler.New(opts))
	return observability.Run(ctx, *opts)
}
