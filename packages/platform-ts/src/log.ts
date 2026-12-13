import { pino, type Logger } from "pino";

export type { Logger };

/** JSON logger tagged with Datadog unified service tags. */
export function createLogger(service: string, version: string): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { service, version, env: process.env.DD_ENV ?? "local" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  });
}
