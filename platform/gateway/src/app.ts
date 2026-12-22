import { bodyParser } from "@koa/bodyparser";
import Router from "@koa/router";
import Koa from "koa";
import { correlationMiddleware, probeRoutes, requestIdMiddleware, type Logger, type ReadyCheck } from "@brokerflow/observability";
import { AccessTokens, MemoryRefreshStore, RefreshTokens, type RefreshStore } from "@brokerflow/security";
import { createAudit, type AuditRecord } from "./audit.js";
import { DEMO_USERS, UserDirectory } from "./auth/users.js";
import type { ServiceClients } from "./clients.js";
import type { GatewayConfig } from "./config.js";
import { ApiError, errorMiddleware } from "./errors.js";
import { authenticate } from "./middleware/auth.js";
import { experimentsMiddleware } from "./middleware/experiments.js";
import { agentRoutes } from "./routes/agents.js";
import { auditRoutes } from "./routes/audit.js";
import { authRoutes } from "./routes/auth.js";
import { documentRoutes } from "./routes/documents.js";
import { listingRoutes } from "./routes/listings.js";
import { meRoutes } from "./routes/me.js";
import { offerRoutes } from "./routes/offers.js";
import { commissionRoutes } from "./routes/commissions.js";
import { partnerTaskRoutes } from "./routes/partner-tasks.js";
import { systemRoutes } from "./routes/system.js";
import { transactionRoutes } from "./routes/transactions.js";

export interface AppDeps {
  config: GatewayConfig;
  clients: ServiceClients;
  logger?: Logger;
  /** Where refresh tokens live: Redis in the stack, memory in tests. */
  refreshStore?: RefreshStore;
  /** Readiness check for /readyz (Redis). */
  ready?: ReadyCheck;
  /** Clock in epoch milliseconds, for tests. */
  now?: () => number;
  /** Where the gateway's own audit events go: the AuditQueue in the stack, an array in tests. */
  recordAudit: (event: AuditRecord) => void;
}

/** A body the parser refuses. Its own error carries the raw body, so it is never passed on, and never logged. */
function refuseBody(err: Error): never {
  if ((err as { status?: number }).status === 413) throw new ApiError(413, "body_too_large", "The request body is too large.");
  throw new ApiError(400, "bad_request", "The request body isn't valid JSON.");
}

/** A file's route reads it after the token and the type are checked, so the JSON parser must not read it first. */
const UPLOAD_PATH = /^\/api\/v3\/transactions\/[^/]+\/documents\/?$/i;

export function createApp({ config, clients, logger, refreshStore, ready, now, recordAudit }: AppDeps): Koa {
  const users = new UserDirectory(DEMO_USERS, config.demoPassword);
  const accessTokens = new AccessTokens(config.jwtSecret, config.accessTokenTtlSeconds, now);
  const refreshTokens = new RefreshTokens(refreshStore ?? new MemoryRefreshStore(), config.refreshTokenTtlSeconds, now);
  const audit = createAudit(recordAudit, now);

  const app = new Koa();
  app.proxy = true;
  app.use(requestIdMiddleware(logger));
  app.use(correlationMiddleware());
  app.use(errorMiddleware(logger));
  app.use((ctx, next) => {
    if (ctx.method === "POST" && UPLOAD_PATH.test(ctx.path)) (ctx as typeof ctx & { disableBodyParser: boolean }).disableBodyParser = true;
    return next();
  });
  app.use(bodyParser({ enableTypes: ["json"], jsonLimit: "100kb", onError: refuseBody }));

  const api = new Router({ prefix: "/api/v3" });
  api.use(authenticate(accessTokens), experimentsMiddleware(config.experiments));
  const routers = [
    meRoutes(),
    offerRoutes(clients, audit),
    transactionRoutes(clients, audit),
    documentRoutes(clients, audit),
    partnerTaskRoutes(clients, audit),
    commissionRoutes(clients, audit),
    agentRoutes(clients, audit),
    listingRoutes(clients, audit),
    auditRoutes(clients, users, audit),
    systemRoutes(clients, config.version, audit),
  ];
  for (const router of routers) {
    api.use(router.routes(), router.allowedMethods());
  }

  for (const router of [probeRoutes(ready), authRoutes({ users, accessTokens, refreshTokens, audit }), api]) {
    app.use(router.routes()).use(router.allowedMethods());
  }
  return app;
}
