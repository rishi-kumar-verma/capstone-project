import Router from "@koa/router";
import type { Context } from "koa";
import { CalculateCommissionRequest, CommissionsQuery, CreateCommissionPlanRequest, RejectCommissionRequest } from "@brokerflow/api-contracts";
import { commission } from "@brokerflow/contracts";
import { audited, type Audit } from "../audit.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { enumValue, toThriftPage } from "../mappers/common.js";
import { toCommissionDto, toCommissionPageDto, toPlanDto } from "../mappers/commissions.js";
import { toMoney } from "../mappers/listings.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

/** Commission plans, a transaction's commission and its payouts (ADR-014). */
export function commissionRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canRead = requirePermission("commission:read", audit, transactionResource);
  const canPrepare = requirePermission("commission:prepare", audit, transactionResource);
  const canApprove = requirePermission("commission:approve", audit, transactionResource);

  /** commission-node records what it did; a failure is recorded here, without the request's text. */
  const change = (ctx: Context, action: string, details: Record<string, string>, run: () => Promise<void>) =>
    audited(ctx, audit, { action, resourceType: "transaction", resourceId: (ctx.params as { id: string }).id, details }, run);

  const step = (path: string, guard: typeof canPrepare, action: string, call: (rc: ReturnType<typeof requestContext>, id: string) => Promise<InstanceType<typeof commission.Commission>>) =>
    router.post(`/transactions/:id/commission/${path}`, guard, (ctx) =>
      change(ctx, action, {}, async () => {
        ctx.body = toCommissionDto(await call(requestContext(ctx), ctx.params.id!));
      }),
    );

  router.get("/commission-plans", requirePermission("commission:read", audit), async (ctx) => {
    ctx.body = { items: (await clients.commission.listPlans(requestContext(ctx))).map(toPlanDto) };
  });

  router.post("/commission-plans", requirePermission("commission:plans", audit), (ctx) =>
    audited(ctx, audit, { action: "plan.create", resourceType: "commission_plan", details: {} }, async () => {
      const body = parseOr400(CreateCommissionPlanRequest, ctx.request.body ?? {});
      const req = new commission.CreatePlanRequest({
        name: body.name,
        agentSplitBps: body.agentSplitBps,
        brokerageFeeMinor: toMoney(body.brokerageFee).amountMinor,
        referralBps: body.referralBps,
      });
      ctx.status = 201;
      ctx.body = toPlanDto(await clients.commission.createPlan(requestContext(ctx, true), req));
    }),
  );

  router.get("/commissions", requirePermission("commission:read", audit), async (ctx) => {
    const query = parseOr400(CommissionsQuery, ctx.query, "Query is invalid");
    const filter = new commission.CommissionFilter({ status: query.status && enumValue(commission.CommissionStatus, query.status) });
    ctx.body = toCommissionPageDto(await clients.commission.listCommissions(requestContext(ctx), filter, toThriftPage(query)));
  });

  // Loading the transaction first applies the caller's scope (an agent sees only their own), and its own id is the
  // one commission-node compares: an address may spell it in capitals.
  router.get("/transactions/:id/commission", canRead, async (ctx) => {
    const rc = requestContext(ctx);
    const { id } = await clients.transaction.getTransaction(rc, ctx.params.id!);
    const view = await clients.commission.getCommission(rc, id);
    ctx.body = { commission: view.commission ? toCommissionDto(view.commission) : null };
  });

  router.post("/transactions/:id/commission", canPrepare, (ctx) =>
    change(ctx, "commission.calculate", {}, async () => {
      const body = parseOr400(CalculateCommissionRequest, ctx.request.body ?? {});
      const req = new commission.CalculateRequest({
        transactionId: ctx.params.id!,
        planId: body.planId,
        rateBps: body.rateBps,
        ...(body.referralPayee ? { referralPayee: body.referralPayee } : {}),
      });
      ctx.status = 201;
      ctx.body = toCommissionDto(await clients.commission.calculate(requestContext(ctx, true), req));
    }),
  );

  step("submit", canPrepare, "commission.submit", (rc, id) => clients.commission.submit(rc, id));
  step("approve", canApprove, "commission.approve", (rc, id) => clients.commission.approve(rc, id));
  step("payouts", canPrepare, "payout.generate", (rc, id) => clients.commission.generatePayouts(rc, id));

  router.post("/transactions/:id/commission/reject", canApprove, (ctx) =>
    change(ctx, "commission.reject", {}, async () => {
      const body = parseOr400(RejectCommissionRequest, ctx.request.body ?? {});
      ctx.body = toCommissionDto(await clients.commission.reject(requestContext(ctx), ctx.params.id!, body.reason));
    }),
  );

  router.post("/transactions/:id/commission/payouts/:payoutId/paid", canPrepare, (ctx) => {
    const { id, payoutId } = ctx.params as { id: string; payoutId: string };
    return change(ctx, "payout.pay", { payoutId }, async () => {
      ctx.body = toCommissionDto(await clients.commission.markPaid(requestContext(ctx), id, payoutId));
    });
  });

  return router;
}
