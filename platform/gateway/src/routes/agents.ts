import Router from "@koa/router";
import { AgentFilter, LicenseInput, OnboardAgentRequest, RejectLicenseRequest } from "@brokerflow/api-contracts";
import { audited, type Audit } from "../audit.js";
import type { User } from "../auth/users.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { toAgentDto, toOfficeDto, toThriftAgentFilter, toThriftLicense, toThriftOnboard } from "../mappers/agents.js";
import { toPageInfo, toThriftPage } from "../mappers/common.js";
import { requirePermission, type ResourceOf } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

/** Routes about an agent: the agent, when the path names one. */
const agentResource: ResourceOf = (ctx) => ({
  resourceType: "agent",
  resourceId: (ctx.params as Record<string, string | undefined> | undefined)?.id,
});

/** Demo steps 1-2: the office manager onboards agents, the managing broker decides their licenses. */
export function agentRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canRead = requirePermission("agent:read", audit, agentResource);
  const canOnboard = requirePermission("agent:onboard", audit, agentResource);
  const canVerify = requirePermission("license:verify", audit, agentResource);

  router.get("/offices", canRead, async (ctx) => {
    ctx.body = { items: (await clients.backoffice.listOffices(requestContext(ctx))).map(toOfficeDto) };
  });

  router.get("/agents", canRead, async (ctx) => {
    const filter = parseOr400(AgentFilter, ctx.query, "Query is invalid");
    const page = await clients.backoffice.listAgents(requestContext(ctx), toThriftAgentFilter(filter), toThriftPage(filter));
    ctx.body = { items: page.items.map(toAgentDto), page: toPageInfo(page.page) };
  });

  router.post("/agents", canOnboard, async (ctx) => {
    await audited(ctx, audit, { action: "agent.onboard", resourceType: "agent" }, async () => {
      const body = parseOr400(OnboardAgentRequest, ctx.request.body);
      ctx.status = 201;
      ctx.body = toAgentDto(await clients.backoffice.onboardAgent(requestContext(ctx), toThriftOnboard(body)));
    });
  });

  // Before "/agents/:id", so "me" is not taken for an id. The caller's own agent record, linked by email.
  router.get("/agents/me", requirePermission("listing:write", audit, agentResource), async (ctx) => {
    const user = ctx.state.user as User;
    ctx.body = toAgentDto(await clients.backoffice.findAgentByEmail(requestContext(ctx), user.email));
  });

  router.get("/agents/:id", canRead, async (ctx) => {
    ctx.body = toAgentDto(await clients.backoffice.getAgent(requestContext(ctx), ctx.params.id!));
  });

  router.post("/agents/:id/license/verify", canVerify, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "license.verify", resourceType: "agent", resourceId: id }, async () => {
      ctx.body = toAgentDto(await clients.backoffice.verifyLicense(requestContext(ctx), id));
    });
  });

  router.post("/agents/:id/license/reject", canVerify, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "license.reject", resourceType: "agent", resourceId: id }, async () => {
      const { reason } = parseOr400(RejectLicenseRequest, ctx.request.body ?? {});
      ctx.body = toAgentDto(await clients.backoffice.rejectLicense(requestContext(ctx), id, reason));
    });
  });

  router.put("/agents/:id/license", canOnboard, async (ctx) => {
    const id = ctx.params.id!;
    await audited(ctx, audit, { action: "license.update", resourceType: "agent", resourceId: id }, async () => {
      const license = parseOr400(LicenseInput, ctx.request.body);
      ctx.body = toAgentDto(await clients.backoffice.updateLicense(requestContext(ctx), id, toThriftLicense(license)));
    });
  });

  return router;
}
