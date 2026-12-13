import { randomUUID } from "node:crypto";
import type { Middleware } from "koa";

const SAFE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Accepts X-Correlation-Id when it is safe to log (at most 100 of [A-Za-z0-9._-]), otherwise makes a UUID.
 * The id is echoed on the response, put on ctx.state, and sent on to the services.
 */
export function correlationMiddleware(): Middleware {
  return async (ctx, next) => {
    const header = ctx.get("X-Correlation-Id");
    const id = SAFE.test(header) ? header : randomUUID();
    ctx.state.correlationId = id;
    ctx.set("X-Correlation-Id", id);
    await next();
  };
}
