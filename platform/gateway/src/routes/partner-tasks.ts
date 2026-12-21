import Router from "@koa/router";
import type { Context } from "koa";
import { AssignPartnerTaskRequest, PartnerTasksQuery, UpdatePartnerTaskRequest } from "@brokerflow/api-contracts";
import { partner } from "@brokerflow/contracts";
import { audited, type Audit } from "../audit.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { enumValue, optional, toThriftPage } from "../mappers/common.js";
import { toPartnerTaskDto, toTaskPageDto } from "../mappers/partner-tasks.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

/** Tasks for outside partners, and the list of open ones across transactions (ADR-013). */
export function partnerTaskRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canRead = requirePermission("transaction:read", audit, transactionResource);
  const canManage = requirePermission("partner:manage", audit, transactionResource);

  /** partner-python records what it did; a failure is recorded here, without the request's text. */
  const change = (ctx: Context, action: string, details: Record<string, string>, run: () => Promise<void>) =>
    audited(ctx, audit, { action, resourceType: "transaction", resourceId: (ctx.params as { id: string }).id, details }, run);

  // partner-python answers any transaction's tasks. Loading the transaction first applies the caller's scope, and its
  // own id is the one partner-python compares: it holds ids as text, and an address may spell one in capitals.
  router.get("/transactions/:id/partner-tasks", canRead, async (ctx) => {
    const rc = requestContext(ctx);
    const { id } = await clients.transaction.getTransaction(rc, ctx.params.id!);
    ctx.body = { items: (await clients.partner.listTasks(rc, id)).map(toPartnerTaskDto) };
  });

  router.post("/transactions/:id/partner-tasks", canManage, (ctx) =>
    change(ctx, "partner.assign", {}, async () => {
      const body = parseOr400(AssignPartnerTaskRequest, ctx.request.body ?? {});
      const req = new partner.AssignTaskRequest({
        transactionId: ctx.params.id!,
        partnerType: enumValue(partner.PartnerType, body.partnerType),
        title: body.title,
        company: body.company,
        slaHours: body.slaHours,
      });
      const task = await clients.partner.assignTask(requestContext(ctx, true), req);
      ctx.status = 201;
      ctx.body = toPartnerTaskDto(task);
    }),
  );

  // The ids go as they are, with no read of the transaction: a status can change while transaction-go is down.
  router.post("/transactions/:id/partner-tasks/:taskId/status", canManage, (ctx) => {
    const { id, taskId } = ctx.params as { id: string; taskId: string };
    return change(ctx, "partner.update", { taskId }, async () => {
      const body = parseOr400(UpdatePartnerTaskRequest, ctx.request.body ?? {});
      const req = new partner.UpdateTaskRequest(
        optional({ transactionId: id, taskId, status: enumValue(partner.TaskStatus, body.status), note: body.note }) as never,
      );
      ctx.body = toPartnerTaskDto(await clients.partner.updateTask(requestContext(ctx), req));
    });
  });

  router.get("/partner-tasks", requirePermission("partner:read", audit), async (ctx) => {
    const query = parseOr400(PartnerTasksQuery, ctx.query, "Query is invalid");
    const filter = new partner.TaskFilter({
      partnerType: query.partnerType && enumValue(partner.PartnerType, query.partnerType),
      health: query.health && enumValue(partner.TaskHealth, query.health),
    });
    ctx.body = toTaskPageDto(await clients.partner.listOpenTasks(requestContext(ctx), filter, toThriftPage(query)));
  });

  return router;
}
