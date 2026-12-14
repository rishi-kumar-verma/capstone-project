import Router from "@koa/router";
import { ActivityQuery, AuditQuery } from "@brokerflow/api-contracts";
import { common, compliance } from "@brokerflow/contracts";
import type { Audit } from "../audit.js";
import type { UserDirectory } from "../auth/users.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { toAuditPageDto, toThriftAuditFilter } from "../mappers/audit.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

const pageOf = ({ page, pageSize }: { page: number; pageSize: number }) => new common.PageRequest({ page, pageSize });

/** The audit trail (ADR-009): a transaction's Activity, and the global Audit log. */
export function auditRoutes(clients: ServiceClients, users: UserDirectory, audit: Audit): Router {
  const router = new Router();

  router.get("/transactions/:id/activity", requirePermission("transaction:read", audit, transactionResource), async (ctx) => {
    const id = ctx.params.id!;
    const query = parseOr400(ActivityQuery, ctx.query, "Query is invalid");
    const rc = requestContext(ctx);
    // Loading the transaction first applies the caller's scope: outside it, this answers 404.
    await clients.transaction.getTransaction(rc, id);
    const filter = new compliance.AuditFilter({ resourceType: "transaction", resourceId: id });
    ctx.body = toAuditPageDto(await clients.compliance.listAuditEvents(rc, filter, pageOf(query)), users);
  });

  router.get("/audit", requirePermission("audit:read", audit), async (ctx) => {
    const query = parseOr400(AuditQuery, ctx.query, "Query is invalid");
    const page = await clients.compliance.listAuditEvents(requestContext(ctx), toThriftAuditFilter(query), pageOf(query));
    ctx.body = toAuditPageDto(page, users);
  });

  return router;
}
