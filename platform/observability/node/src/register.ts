// Preload for every Node entry point: `node --import @brokerflow/observability/register dist/main.js`.
// It must run before the app imports http, koa, pg or ioredis so they can be instrumented.
import { register } from "node:module";
import { startTelemetry } from "./telemetry.js";

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  // Lets the instrumentations patch modules loaded with `import` as well as `require`.
  register("@opentelemetry/instrumentation/hook.mjs", import.meta.url);
  await startTelemetry();
}
