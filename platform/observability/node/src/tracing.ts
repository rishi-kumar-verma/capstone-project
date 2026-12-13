// Import this module first in an entrypoint: `import "@brokerflow/observability/tracing";`
// Datadog tracing starts only when DD_TRACE_ENABLED=true.
if (process.env.DD_TRACE_ENABLED === "true") {
  const { default: tracer } = await import("dd-trace");
  tracer.init({ logInjection: true });
}

export {};
