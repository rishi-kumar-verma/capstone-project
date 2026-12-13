import Router from "@koa/router";
import type { Context } from "koa";
import { common, deal } from "@brokerflow/contracts";
import type { ServiceClients } from "../clients.js";
import { ApiError } from "../errors.js";
import { ALL_ROLES, requireRole } from "../middleware/auth.js";
import { parseCreateDeal, parseDealFilter, parsePage, toDealDto } from "../mappers/deal.js";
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

export function dealRoutes(clients: ServiceClients): Router {
  const router = new Router({ prefix: "/deals" });

  router.get("/", requireRole(...ALL_ROLES), async (ctx) => {
    const query = ctx.query as Record<string, unknown>;
    const page = await clients.deal.listDeals(requestContext(ctx), parseDealFilter(query), parsePage(query));
    ctx.body = {
      items: page.items.map(toDealDto),
      page: { page: page.page.page, pageSize: page.page.pageSize, total: page.page.total },
    };
  });

  router.post("/", requireRole("coordinator"), async (ctx) => {
    const req = parseCreateDeal(ctx.request.body);
    ctx.status = 201;
    ctx.body = toDealDto(await clients.deal.createDeal(requestContext(ctx, true), req));
  });

  router.get("/:id", requireRole(...ALL_ROLES), async (ctx) => {
    ctx.body = toDealDto(await clients.deal.getDeal(requestContext(ctx), ctx.params.id!));
  });

  router.post("/:id/milestones/:milestoneId/complete", requireRole("coordinator"), async (ctx) => {
    const body = (ctx.request.body ?? {}) as { evidence?: unknown };
    const req = new deal.CompleteMilestoneRequest({
      dealId: ctx.params.id!,
      milestoneId: ctx.params.milestoneId!,
      ...(typeof body.evidence === "string" && body.evidence ? { evidence: body.evidence } : {}),
    } as never);
    ctx.body = toDealDto(await clients.deal.completeMilestone(requestContext(ctx), req));
  });

  return router;
}
