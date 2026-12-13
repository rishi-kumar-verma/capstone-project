import { bodyParser } from "@koa/bodyparser";
import Router from "@koa/router";
import Koa from "koa";
import { probeRoutes, requestIdMiddleware, type Logger } from "@brokerflow/observability";
import { TokenService } from "./auth/tokens.js";
import { DEMO_USERS, UserDirectory, type User } from "./auth/users.js";
import type { ServiceClients } from "./clients.js";
import type { GatewayConfig } from "./config.js";
import { errorMiddleware } from "./errors.js";
import { authenticate } from "./middleware/auth.js";
import { experimentsMiddleware } from "./middleware/experiments.js";
import { loginRoute } from "./routes/auth.js";
import { transactionRoutes } from "./routes/transactions.js";
import { systemRoutes } from "./routes/system.js";

export interface AppDeps {
  config: GatewayConfig;
  clients: ServiceClients;
  logger?: Logger;
}

export function createApp({ config, clients, logger }: AppDeps): Koa {
  const users = new UserDirectory(DEMO_USERS, config.demoPassword);
  const tokens = new TokenService(config.jwtSecret, config.tokenTtlSeconds);

  const app = new Koa();
  app.proxy = true;
  app.use(requestIdMiddleware(logger));
  app.use(errorMiddleware(logger));
  app.use(bodyParser({ enableTypes: ["json"], jsonLimit: "100kb" }));

  const probes = probeRoutes();
  const login = loginRoute(users, tokens);

  const api = new Router({ prefix: "/api/v3" });
  api.use(authenticate(tokens), experimentsMiddleware(config.experiments));
  api.get("/me", (ctx) => {
    ctx.body = { user: ctx.state.user as User, experiments: ctx.state.experiments ?? {} };
  });
  const transactions = transactionRoutes(clients);
  const system = systemRoutes(clients, config.version);
  api.use(transactions.routes(), transactions.allowedMethods());
  api.use(system.routes(), system.allowedMethods());

  for (const router of [probes, login, api]) {
    app.use(router.routes()).use(router.allowedMethods());
  }
  return app;
}
