import Router from "@koa/router";
import type { Context } from "koa";
import { CompleteMilestoneRequest, CreateTransactionRequest, TransactionFilter } from "@brokerflow/api-contracts";
import { common, transaction } from "@brokerflow/contracts";
import { audited, type Audit } from "../audit.js";
import type { User } from "../auth/users.js";
import type { ServiceClients } from "../clients.js";
import { ApiError, parseOr400 } from "../errors.js";
import { toStatsDto, toThriftCreate, toThriftFilter, toThriftPage, toTransactionDto } from "../mappers/transaction.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";

/** RequestContext for Thrift calls: who is calling, at what scope, under which correlation id. */
function requestContext(ctx: Context, useIdempotencyKey = false) {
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

/** With "own" scope, a new transaction must name the caller as the buyer's or listing agent. */
function assertCallerIsAgent(body: CreateTransactionRequest, email: string): void {
  const self = email.toLowerCase();
  const named = body.parties.some((p) => (p.role === "buyer_agent" || p.role === "listing_agent") && p.email?.toLowerCase() === self);
  if (!named) {
    throw new ApiError(400, "validation_failed", "Request body is invalid", [
      { field: "parties", message: "Add yourself as the buyer's agent or listing agent." },
    ]);
  }
}

export function transactionRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router({ prefix: "/transactions" });
  const canRead = requirePermission("transaction:read", audit, transactionResource);

  router.get("/", canRead, async (ctx) => {
    const filter = parseOr400(TransactionFilter, ctx.query, "Query is invalid");
    const page = await clients.transaction.listTransactions(requestContext(ctx), toThriftFilter(filter), toThriftPage(filter));
    ctx.body = {
      items: page.items.map(toTransactionDto),
      page: { page: page.page.page, pageSize: page.page.pageSize, total: page.page.total },
    };
  });

  // Before "/:id", so "stats" is not taken for an id.
  router.get("/stats", canRead, async (ctx) => {
    ctx.body = toStatsDto(await clients.transaction.getStats(requestContext(ctx)));
  });

  router.get("/:id", canRead, async (ctx) => {
    ctx.body = toTransactionDto(await clients.transaction.getTransaction(requestContext(ctx), ctx.params.id!));
  });

  router.post("/", requirePermission("transaction:create", audit, transactionResource), async (ctx) => {
    await audited(ctx, audit, { action: "transaction.create", resourceType: "transaction" }, async () => {
      const body = parseOr400(CreateTransactionRequest, ctx.request.body);
      if (ctx.state.scope === "own") assertCallerIsAgent(body, (ctx.state.user as User).email);
      const created = await clients.transaction.createTransaction(requestContext(ctx, true), toThriftCreate(body));
      ctx.status = 201;
      ctx.body = toTransactionDto(created);
    });
  });

  router.post("/:id/milestones/:milestoneId/complete", requirePermission("milestone:complete", audit, transactionResource), async (ctx) => {
    const { id, milestoneId } = ctx.params as { id: string; milestoneId: string };
    const target = { action: "milestone.complete", resourceType: "transaction", resourceId: id, details: { milestoneId } };
    await audited(ctx, audit, target, async () => {
      const { evidence } = parseOr400(CompleteMilestoneRequest, ctx.request.body ?? {});
      const req = new transaction.CompleteMilestoneRequest({ transactionId: id, milestoneId, ...(evidence ? { evidence } : {}) } as never);
      ctx.body = toTransactionDto(await clients.transaction.completeMilestone(requestContext(ctx), req));
    });
  });

  return router;
}
