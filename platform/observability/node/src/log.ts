import { context, isSpanContextValid, trace, type Context } from "@opentelemetry/api";
import { pino, type Logger } from "pino";

export type { Logger };

/** Adds trace_id and span_id of the active span to a log line, so logs and traces link up. */
export function logMixin(): Record<string, string> {
  const span = trace.getActiveSpan()?.spanContext();
  return span && isSpanContextValid(span) ? { trace_id: span.traceId, span_id: span.spanId } : {};
}

/** The trace id of the span active in ctx, if any: audit events carry it so the trail links to traces. */
export function currentTraceId(ctx: Context = context.active()): string | undefined {
  const spanContext = trace.getSpanContext(ctx);
  return spanContext && isSpanContextValid(spanContext) ? spanContext.traceId : undefined;
}

/** JSON logger tagged with the service, version and environment. */
export function createLogger(service: string, version: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { service, version, env: process.env.APP_ENV ?? "development" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    mixin: logMixin,
  });
}
