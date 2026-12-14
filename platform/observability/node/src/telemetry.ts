// OpenTelemetry for Node services: traces and metrics over OTLP/HTTP, on only when
// OTEL_EXPORTER_OTLP_ENDPOINT is set. Entry points load it with `node --import @brokerflow/observability/register`.
import { context, metrics, propagation, trace } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { HostMetrics } from "@opentelemetry/host-metrics";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { BatchSpanProcessor, SimpleSpanProcessor, type SpanExporter } from "@opentelemetry/sdk-trace";

export const METRIC_INTERVAL_MS = 15_000;

export interface TelemetryOptions {
  /** service.name, unless OTEL_SERVICE_NAME is set. Defaults to the npm package name. */
  serviceName?: string;
  /** service.version. Defaults to SERVICE_VERSION. */
  version?: string;
  env?: Record<string, string | undefined>;
  /** Test hook: export spans synchronously to this exporter instead of OTLP (no metrics). */
  exporter?: SpanExporter;
  /** Auto-instrument http, koa, pg, ioredis and the rest. Default true. */
  instrumentations?: boolean;
}

export interface Telemetry {
  enabled: boolean;
  shutdown(): Promise<void>;
}

const disabled: Telemetry = { enabled: false, shutdown: async () => {} };

const PROBES = new Set(["/healthz", "/readyz"]);
/** Liveness and readiness probes, polled every few seconds: not traced, as in the Go and Python kits. */
export function isHealthProbe(url: string | undefined): boolean {
  return PROBES.has((url ?? "").split("?")[0]!);
}
let active: Telemetry = disabled;

/** Starts telemetry when OTEL_EXPORTER_OTLP_ENDPOINT is set (or a test exporter is given). */
export async function startTelemetry(options: TelemetryOptions = {}): Promise<Telemetry> {
  const env = options.env ?? process.env;
  const otlp = !options.exporter;
  if (otlp && !env.OTEL_EXPORTER_OTLP_ENDPOINT) return disabled;

  const serviceName = env.OTEL_SERVICE_NAME ?? options.serviceName ?? process.env.npm_package_name ?? "brokerflow-service";
  const resource = resourceFromAttributes({
    "service.name": serviceName,
    "service.version": options.version ?? env.SERVICE_VERSION ?? "dev",
    "deployment.environment": env.APP_ENV ?? "development",
  });

  const instrumentations = [];
  if (options.instrumentations !== false) {
    // Loaded only when needed: it pulls in every instrumentation package.
    const { getNodeAutoInstrumentations } = await import("@opentelemetry/auto-instrumentations-node");
    instrumentations.push(
      getNodeAutoInstrumentations({
        "@opentelemetry/instrumentation-fs": { enabled: false },
        "@opentelemetry/instrumentation-http": { ignoreIncomingRequestHook: (req) => isHealthProbe(req.url) },
      }),
    );
  }

  const sdk = new NodeSDK({
    resource,
    autoDetectResources: false,
    spanProcessors: [
      otlp ? new BatchSpanProcessor({ exporter: new OTLPTraceExporter() }) : new SimpleSpanProcessor({ exporter: options.exporter! }),
    ],
    metricReaders: otlp
      ? [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: METRIC_INTERVAL_MS })]
      : [],
    // Logs stay on stdout as JSON; only traces and metrics are exported.
    logRecordProcessors: [],
    instrumentations,
  });
  sdk.start();
  if (otlp) new HostMetrics({ name: serviceName }).start();

  active = {
    enabled: true,
    shutdown: async () => {
      active = disabled;
      await sdk.shutdown().catch(() => undefined);
      // Release the global providers, so telemetry can start again (tests) instead of being ignored.
      trace.disable();
      metrics.disable();
      propagation.disable();
      context.disable();
    },
  };
  return active;
}

/** Flushes and stops telemetry started in this process, if any (called on graceful shutdown). */
export function shutdownTelemetry(): Promise<void> {
  return active.shutdown();
}

/**
 * A counter on the global meter provider. Create it after telemetry starts (the --import preload runs
 * startTelemetry before the app loads); before that, and with telemetry off, it counts nothing.
 */
export function createCounter(name: string, description: string): { add(value: number): void } {
  const counter = metrics.getMeter("brokerflow").createCounter(name, { description });
  return { add: (value) => counter.add(value) };
}
