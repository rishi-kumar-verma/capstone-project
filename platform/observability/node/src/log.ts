import { isSpanContextValid, trace } from "@opentelemetry/api";
import { pino, type Logger } from "pino";

export type { Logger };

/** Adds trace_id and span_id of the active span to a log line, so logs and traces link up. */
export function logMixin(): Record<string, string> {
  const context = trace.getActiveSpan()?.spanContext();
  return context && isSpanContextValid(context) ? { trace_id: context.traceId, span_id: context.spanId } : {};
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
