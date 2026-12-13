import { randomUUID } from "node:crypto";
import { context, trace } from "@opentelemetry/api";
import { getRPCMetadata } from "@opentelemetry/core";
import type { Middleware } from "koa";

const SAFE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Accepts X-Correlation-Id when it is safe to log (at most 100 of [A-Za-z0-9._-]), otherwise makes a UUID.
 * The id is echoed on the response, put on ctx.state.correlationId, and recorded on the HTTP server span
 * as brokerflow.correlation_id.
 */
export function correlationMiddleware(): Middleware {
  return async (ctx, next) => {
    const header = ctx.get("X-Correlation-Id");
    const id = SAFE.test(header) ? header : randomUUID();
    ctx.state.correlationId = id;
    ctx.set("X-Correlation-Id", id);
    // The HTTP instrumentation keeps the server span in the RPC metadata; fall back to the active span.
    const span = getRPCMetadata(context.active())?.span ?? trace.getActiveSpan();
    span?.setAttribute("brokerflow.correlation_id", id);
    await next();
  };
}
