import type { Context } from "koa";
import { common } from "@brokerflow/contracts";
import type { User } from "./auth/users.js";
import { ApiError } from "./errors.js";

/** RequestContext for Thrift calls: who is calling, at what scope, under which correlation id. */
export function requestContext(ctx: Context, useIdempotencyKey = false) {
  const user = ctx.state.user as User;
  let requestId = ctx.state.requestId as string;
  const key = ctx.get("Idempotency-Key");
  if (useIdempotencyKey && key) {
    if (key.length > 100) throw new ApiError(400, "validation_failed", "Idempotency-Key is too long");
    requestId = key;
  }
  return new common.RequestContext({
    requestId,
    userId: user.id,
    role: user.role,
    email: user.email,
    scope: (ctx.state.scope as string | undefined) ?? "all",
    correlationId: ctx.state.correlationId as string,
  });
}
