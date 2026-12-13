import Router from "@koa/router";
import type { Context } from "koa";
import { common, transaction } from "@brokerflow/contracts";
import type { ServiceClients } from "../clients.js";
import { ApiError } from "../errors.js";
import { ALL_ROLES, requireRole } from "../middleware/auth.js";
import { parseCreateTransaction, parseTransactionFilter, parsePage, toTransactionDto } from "../mappers/transaction.js";
import type { User } from "../auth/users.js";

/** RequestContext for Thrift calls; an Idempotency-Key header (if any) becomes the request id. */
function requestContext(ctx: Context, useIdempotencyKey = false) {
  const user = ctx.state.user as User;
  let requestId = ctx.state.requestId as string;
  const key = ctx.get("Idempotency-Key");
  if (useIdempotencyKey && key) {
    if (key.length > 100) throw new ApiError(400, "validation_failed", "Idempotency-Key is too long");
    requestId = key;
  }
  return new common.RequestContext({ requestId, userId: user.id, role: user.role });
}

export function transactionRoutes(clients: ServiceClients): Router {
  const router = new Router({ prefix: "/transactions" });

  router.get("/", requireRole(...ALL_ROLES), async (ctx) => {
    const query = ctx.query as Record<string, unknown>;
    const page = await clients.transaction.listTransactions(requestContext(ctx), parseTransactionFilter(query), parsePage(query));
    ctx.body = {
      items: page.items.map(toTransactionDto),
      page: { page: page.page.page, pageSize: page.page.pageSize, total: page.page.total },
    };
  });

  router.post("/", requireRole("coordinator"), async (ctx) => {
    const req = parseCreateTransaction(ctx.request.body);
    ctx.status = 201;
    ctx.body = toTransactionDto(await clients.transaction.createTransaction(requestContext(ctx, true), req));
  });

  router.get("/:id", requireRole(...ALL_ROLES), async (ctx) => {
    ctx.body = toTransactionDto(await clients.transaction.getTransaction(requestContext(ctx), ctx.params.id!));
  });

  router.post("/:id/milestones/:milestoneId/complete", requireRole("coordinator"), async (ctx) => {
    const body = (ctx.request.body ?? {}) as { evidence?: unknown };
    const req = new transaction.CompleteMilestoneRequest({
      transactionId: ctx.params.id!,
      milestoneId: ctx.params.milestoneId!,
      ...(typeof body.evidence === "string" && body.evidence ? { evidence: body.evidence } : {}),
    } as never);
    ctx.body = toTransactionDto(await clients.transaction.completeMilestone(requestContext(ctx), req));
  });

  return router;
}
