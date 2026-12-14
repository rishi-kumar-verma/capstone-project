import Router from "@koa/router";
import { common } from "@brokerflow/contracts";
import type { ServiceClients } from "../clients.js";
import { SERVICE_NAMES } from "../config.js";
import type { Audit } from "../audit.js";
import { requirePermission } from "../middleware/auth.js";

const STATE: Record<number, string> = {
  [common.HealthState.OK]: "ok",
  [common.HealthState.DEGRADED]: "degraded",
  [common.HealthState.DOWN]: "down",
};

export function systemRoutes(clients: ServiceClients, gatewayVersion: string, audit: Audit): Router {
  const router = new Router({ prefix: "/system" });
  router.get("/health", requirePermission("system:health", audit), async (ctx) => {
    const results = await Promise.allSettled(SERVICE_NAMES.map((name) => clients.health(name)));
    ctx.body = {
      gateway: { state: "ok", version: gatewayVersion },
      services: results.map((r, i) =>
        r.status === "fulfilled"
          ? { name: SERVICE_NAMES[i], state: STATE[r.value.state] ?? "down", version: r.value.version, checks: r.value.checks }
          : { name: SERVICE_NAMES[i], state: "down", version: null, checks: { error: "unreachable" } },
      ),
    };
  });
  return router;
}
