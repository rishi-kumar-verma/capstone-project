# ADR-008: Observability with OpenTelemetry, Jaeger, Prometheus and Grafana

- **Status:** Accepted (replaces the first pass's Datadog setup)
- **Date:** 2026-12-13

## Context

A request crosses the browser, the web server, the gateway and one or more services in three
languages. Operators need one trace per request, request rate, errors and latency per service, and
logs they can join to traces. The first pass used Datadog's agent and libraries; the requirements doc
specifies OpenTelemetry with Jaeger, Prometheus and Grafana.

## Decision

- **OpenTelemetry in every process**, through one kit per language (`platform/observability`):
  - **Node.js:** the SDK with auto-instrumentation and host metrics, preloaded with
    `--import @brokerflow/observability/register`.
  - **Go:** `otelhttp`, pgx tracing, runtime and process metrics.
  - **Python:** FastAPI and psycopg instrumentation, system metrics.
  - Telemetry is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
  - Liveness and readiness probes are never traced.
- **One pipeline.** Services send OTLP over HTTP to the OpenTelemetry Collector. The Collector sends
  traces to Jaeger and exposes metrics for Prometheus. `service_name`, `service_version` and
  `deployment_environment` become labels. Grafana is provisioned with both data sources and a
  "BrokerFlow services" dashboard: request rate, p95 latency, error rate, throughput, CPU and memory
  per service.
- **Names.** `OTEL_SERVICE_NAME`, `SERVICE_VERSION` and `APP_ENV` describe each process. HTTP metrics
  use the stable semantic conventions (`OTEL_SEMCONV_STABILITY_OPT_IN=http`).
- **Correlation.**
  - The browser's `X-Correlation-Id` (or a generated one) travels to every hop.
  - It appears on server spans as `brokerflow.correlation_id` and in logs as `correlation_id`.
- **Logs** stay JSON on stdout, one line per event, with `time`, `level`, `msg`, `service`,
  `version`, `env`, `request_id`, `correlation_id`, and `trace_id` and `span_id` inside a span. The
  platform's log collector ships them; they are not exported through OTLP.

## Alternatives considered

- **Datadog (the first pass).**
  - Rich and managed, but the doc names an open stack.
  - It needs an agent and an API key even for local work.
  - It ties instrumentation to one vendor.
  - The Collector can still export to Datadog later without touching the services.
- **Prometheus client libraries in each service.** Mature, but a second instrumentation path next
  to tracing; OpenTelemetry covers both.
- **Exporting logs through OTLP.** Unified, but the log SDKs are less mature across the three
  languages, and stdout JSON works with every runtime and collector.

## Consequences

- A request can be followed end to end in Jaeger by its correlation id (covered by the integration
  suite), and every service appears on the Grafana dashboard without per-service work.
- Metric names differ slightly by runtime (for example memory: `process_memory_usage` for Node.js,
  `process_memory_usage_bytes` for Python, `go_memory_used_bytes` for Go); the dashboard queries
  all three.
- Collector upgrades can rename options (0.167 replaced `resource_to_telemetry_conversion` with
  `resource_constant_labels`); pin its version and validate the config on upgrade.
