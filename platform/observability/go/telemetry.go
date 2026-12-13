package observability

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/host"
	"go.opentelemetry.io/contrib/instrumentation/runtime"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

// MetricInterval is how often metrics are exported.
const MetricInterval = 15 * time.Second

// TelemetryEnabled reports whether OpenTelemetry export is configured (OTEL_EXPORTER_OTLP_ENDPOINT is set).
func TelemetryEnabled() bool {
	return os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") != ""
}

// StartTelemetry sets up OpenTelemetry tracing and metrics (OTLP over HTTP, plus Go runtime metrics)
// when OTEL_EXPORTER_OTLP_ENDPOINT is set. It returns a function that flushes and shuts everything down;
// without an endpoint it does nothing.
func StartTelemetry(ctx context.Context, name, version string) (stop func()) {
	if !TelemetryEnabled() {
		return func() {}
	}
	res := telemetryResource(name, version)
	// The exporters read OTEL_EXPORTER_OTLP_ENDPOINT (and the other OTEL_EXPORTER_OTLP_* settings) themselves.
	traceExporter, err := otlptracehttp.New(ctx)
	if err != nil {
		slog.Warn("telemetry disabled: trace exporter", slog.String("error", err.Error()))
		return func() {}
	}
	metricExporter, err := otlpmetrichttp.New(ctx)
	if err != nil {
		_ = traceExporter.Shutdown(ctx)
		slog.Warn("telemetry disabled: metric exporter", slog.String("error", err.Error()))
		return func() {}
	}
	tracerProvider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(traceExporter), sdktrace.WithResource(res))
	meterProvider := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metricExporter, sdkmetric.WithInterval(MetricInterval))),
		sdkmetric.WithResource(res),
	)
	otel.SetTracerProvider(tracerProvider)
	otel.SetMeterProvider(meterProvider)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(propagation.TraceContext{}, propagation.Baggage{}))
	if err := runtime.Start(runtime.WithMeterProvider(meterProvider)); err != nil {
		slog.Warn("runtime metrics not started", slog.String("error", err.Error()))
	}
	// Process CPU time (process.cpu.time), as the Node and Python kits report it.
	if err := host.Start(host.WithMeterProvider(meterProvider)); err != nil {
		slog.Warn("host metrics not started", slog.String("error", err.Error()))
	}
	return func() {
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = errors.Join(tracerProvider.Shutdown(shutdownCtx), meterProvider.Shutdown(shutdownCtx))
	}
}

// telemetryResource describes this process: service.name (OTEL_SERVICE_NAME wins), service.version
// and deployment.environment (APP_ENV).
func telemetryResource(name, version string) *resource.Resource {
	return resource.NewSchemaless(
		attribute.String("service.name", EnvString("OTEL_SERVICE_NAME", name)),
		attribute.String("service.version", version),
		attribute.String("deployment.environment", EnvString("APP_ENV", "development")),
	)
}
