// Command transaction-go serves TransactionService (Thrift over HTTP).
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/handler"
	"brokerflow/transaction-go/internal/store"
	"brokerflow/transaction-go/migrations"
)

const serviceName = "transaction-go"

func main() {
	port := observability.EnvInt("PORT", 9101)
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

	// Audit events wait in the outbox until compliance-node has them (ADR-009), so this service
	// stays ready while compliance-node is down.
	caller := observability.NewThriftCaller(observability.EnvString("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift"), 5*time.Second)
	relay, err := audit.NewRelay(audit.PostgresOutbox{Pool: pool}, audit.ThriftSender{Caller: caller, Source: serviceName}, log, nil)
	if err != nil {
		return err
	}
	go relay.Run(ctx)

	opts := &observability.Options{
		Name:    serviceName,
		Version: version,
		Port:    port,
		Logger:  log,
		Ready:   func(ctx context.Context) error { return pool.Ping(ctx) },
	}
	// Opening a transaction from an offer reads the offer from property-go (ADR-010).
	offers := handler.PropertyOffers{
		Caller: observability.NewThriftCaller(observability.EnvString("PROPERTY_GO_URL", "http://property-go:9106/thrift"), 2*time.Second),
	}
	// Closing a sale asks compliance-node and partner-python, then marks the listing sold. Each call has 2 seconds,
	// so the whole close stays inside the gateway's 5; the audit relay's slower caller above is not reused.
	closing := handler.ThriftClosing{
		Compliance: observability.NewThriftCaller(observability.EnvString("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift"), 2*time.Second),
		Partner:    observability.NewThriftCaller(observability.EnvString("PARTNER_PYTHON_URL", "http://partner-python:9103/thrift"), 2*time.Second),
		Property:   observability.NewThriftCaller(observability.EnvString("PROPERTY_GO_URL", "http://property-go:9106/thrift"), 2*time.Second),
	}
	opts.Processor = transaction.NewTransactionServiceProcessor(handler.New(store.NewPostgres(pool), offers, closing, opts, time.Now, log))
	return observability.Run(ctx, *opts)
}
