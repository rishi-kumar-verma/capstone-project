// Command property-go serves PropertyService (Thrift over HTTP).
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/handler"
	"brokerflow/property-go/internal/store"
	"brokerflow/property-go/migrations"
)

const serviceName = "property-go"

func main() {
	port := observability.EnvInt("PORT", 9106)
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

	// Audit events wait in the outbox until compliance-node has them (ADR-009).
	compliance := observability.NewThriftCaller(observability.EnvString("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift"), 5*time.Second)
	relay, err := audit.NewRelay(audit.PostgresOutbox{Pool: pool}, audit.ThriftSender{Caller: compliance, Source: serviceName}, log, nil)
	if err != nil {
		return err
	}
	go relay.Run(ctx)

	// Registering and publishing read the listing agent from backoffice-go (ADR-010).
	agents := handler.BackofficeAgents{
		Caller: observability.NewThriftCaller(observability.EnvString("BACKOFFICE_GO_URL", "http://backoffice-go:9105/thrift"), 2*time.Second),
	}
	opts := &observability.Options{
		Name:    serviceName,
		Version: version,
		Port:    port,
		Logger:  log,
		Ready:   func(ctx context.Context) error { return pool.Ping(ctx) },
	}
	opts.Processor = property.NewPropertyServiceProcessor(handler.New(store.NewPostgres(pool), agents, opts, time.Now, log))
	return observability.Run(ctx, *opts)
}
