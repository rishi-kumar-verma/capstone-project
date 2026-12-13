// Command deal-orchestrator serves DealService (Thrift over HTTP).
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"brokerflow/contracts/gen/deal"
	"brokerflow/deal-orchestrator/internal/handler"
	"brokerflow/deal-orchestrator/internal/store"
	"brokerflow/deal-orchestrator/migrations"
	"brokerflow/platform"
)

const serviceName = "deal-orchestrator"

func main() {
	port := platform.EnvInt("PORT", 9101)
	platform.RunHealthcheckIfRequested(port)

	version := platform.EnvString("DD_VERSION", "dev")
	log := platform.NewLogger(serviceName, version)
	stopTracing := platform.StartTracing(serviceName, version)
	defer stopTracing()

	if err := run(port, version, log); err != nil {
		log.Error("service stopped", slog.String("error", err.Error()))
		os.Exit(1)
	}
}

func run(port int, version string, log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dbURL := os.Getenv("DATABASE_URL")
	if err := platform.WaitForDB(ctx, dbURL, 60*time.Second); err != nil {
		return err
	}
	if err := platform.Migrate(ctx, dbURL, migrations.FS); err != nil {
		return err
	}
	pool, err := platform.OpenDB(ctx, dbURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	opts := &platform.Options{
		Name:    serviceName,
		Version: version,
		Port:    port,
		Logger:  log,
		Ready:   func(ctx context.Context) error { return pool.Ping(ctx) },
	}
	opts.Processor = deal.NewDealServiceProcessor(handler.New(store.NewPostgres(pool), opts, time.Now, log))
	return platform.Run(ctx, *opts)
}
