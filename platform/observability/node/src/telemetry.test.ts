import { afterEach, describe, expect, it } from "@jest/globals";
import { context, trace } from "@opentelemetry/api";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import Koa from "koa";
import { pino } from "pino";
import request from "supertest";
import { correlationMiddleware } from "./correlation.js";
import { logMixin } from "./log.js";
import { createCounter, isHealthProbe, startTelemetry, type Telemetry } from "./telemetry.js";

let telemetry: Telemetry | undefined;
afterEach(async () => {
  await telemetry?.shutdown();
  telemetry = undefined;
});

function captureLogger() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino({ mixin: logMixin }, { write: (line: string) => void lines.push(JSON.parse(line)) });
  return { logger, lines };
}

describe("startTelemetry", () => {
  it("is a no-op without OTEL_EXPORTER_OTLP_ENDPOINT", async () => {
    telemetry = await startTelemetry({ env: {} });
    expect(telemetry.enabled).toBe(false);
    await expect(telemetry.shutdown()).resolves.toBeUndefined();
  });

  it("exports spans with the service resource, and log lines inside a span carry its ids", async () => {
    const exporter = new InMemorySpanExporter();
    telemetry = await startTelemetry({
      serviceName: "probe",
      version: "1.2.3",
      env: { APP_ENV: "test" },
      exporter,
      instrumentations: false,
    });
    expect(telemetry.enabled).toBe(true);
    const { logger, lines } = captureLogger();

    const ids = trace.getTracer("test").startActiveSpan("unit-of-work", (span) => {
      logger.info("inside");
      span.end();
      return span.spanContext();
    });
    logger.info("outside");

    const [finished] = exporter.getFinishedSpans();
    expect(finished?.name).toBe("unit-of-work");
    expect(finished?.resource.attributes).toMatchObject({
      "service.name": "probe",
      "service.version": "1.2.3",
      "deployment.environment": "test",
    });
    expect(lines.find((l) => l.msg === "inside")).toMatchObject({ trace_id: ids.traceId, span_id: ids.spanId });
    expect(lines.find((l) => l.msg === "outside")).not.toHaveProperty("trace_id");
  });

  it("with an endpoint, starts OTLP export and shuts down cleanly", async () => {
    // Nothing listens there: exports fail quietly in the background.
    telemetry = await startTelemetry({ serviceName: "probe", env: { OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1" }, instrumentations: false });
    expect(telemetry.enabled).toBe(true);
    trace.getTracer("test").startSpan("s").end();
    await expect(telemetry.shutdown()).resolves.toBeUndefined();
    telemetry = undefined;
  });

  it("OTEL_SERVICE_NAME overrides the default service name", async () => {
    const exporter = new InMemorySpanExporter();
    telemetry = await startTelemetry({ serviceName: "probe", env: { OTEL_SERVICE_NAME: "renamed" }, exporter, instrumentations: false });
    trace.getTracer("test").startSpan("s").end();
    expect(exporter.getFinishedSpans()[0]?.resource.attributes["service.name"]).toBe("renamed");
  });
});

describe("correlation id on the server span", () => {
  it("is set as brokerflow.correlation_id on the active span", async () => {
    const exporter = new InMemorySpanExporter();
    telemetry = await startTelemetry({ serviceName: "probe", env: {}, exporter, instrumentations: false });
    const tracer = trace.getTracer("test");
    const app = new Koa();
    // Stand-in for the HTTP instrumentation: a server span around the request.
    app.use(async (_ctx, next) => {
      const span = tracer.startSpan("GET /");
      try {
        await context.with(trace.setSpan(context.active(), span), next);
      } finally {
        span.end();
      }
    });
    app.use(correlationMiddleware());
    app.use((ctx) => {
      ctx.body = "ok";
    });
    await request(app.callback()).get("/").set("X-Correlation-Id", "corr-7");
    expect(exporter.getFinishedSpans()[0]?.attributes["brokerflow.correlation_id"]).toBe("corr-7");
  });
});

describe("isHealthProbe", () => {
  it("matches the liveness and readiness paths, with or without a query", () => {
    expect(isHealthProbe("/healthz")).toBe(true);
    expect(isHealthProbe("/readyz?verbose=1")).toBe(true);
    expect(isHealthProbe("/thrift")).toBe(false);
    expect(isHealthProbe("/healthz/extra")).toBe(false);
    expect(isHealthProbe(undefined)).toBe(false);
  });
});

it("creates counters that are safe to use before telemetry starts", () => {
  expect(() => createCounter("test_counter", "A counter for this test.").add(1)).not.toThrow();
});
