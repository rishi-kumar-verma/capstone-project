import { bodyParser } from "@koa/bodyparser";
import Koa from "koa";
import session from "koa-session";
import { probeRoutes, requestIdMiddleware, type Logger } from "@brokerflow/observability";
import type { BffConfig } from "./config.js";
import { GatewayUnavailableError } from "./gateway-client.js";
import { bffRoutes } from "./routes/bff.js";
import type { MemorySessionStore } from "./session.js";
import { staticWebApp } from "./static.js";

export interface BffDeps {
  config: BffConfig;
  sessions: MemorySessionStore;
  logger?: Logger;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function createApp({ config, sessions, logger }: BffDeps): Koa {
  const app = new Koa();
  app.keys = config.sessionKeys;
  app.proxy = true;

  app.use(requestIdMiddleware(logger));
  app.use(async (ctx, next) => {
    try {
      await next();
      if (ctx.status === 404 && ctx.body === undefined && ctx.path.startsWith("/bff")) {
        ctx.status = 404;
        ctx.body = { error: { code: "not_found", message: "Route not found" }, requestId: ctx.state.requestId };
      }
    } catch (err) {
      const unavailable = err instanceof GatewayUnavailableError;
      if (!unavailable) logger?.error({ err, request_id: ctx.state.requestId }, "bff request failed");
      ctx.status = unavailable ? 502 : 500;
      ctx.body = {
        error: unavailable
          ? { code: "gateway_unavailable", message: "The API gateway is unavailable" }
          : { code: "internal_error", message: "Unexpected error" },
        requestId: ctx.state.requestId,
      };
    }
  });
  // CSRF guard: with SameSite=Strict cookies, also require JSON for every state-changing /bff call.
  app.use(async (ctx, next) => {
    if (ctx.path.startsWith("/bff") && !SAFE_METHODS.has(ctx.method) && !ctx.is("application/json")) {
      ctx.status = 415;
      ctx.body = { error: { code: "unsupported_media_type", message: "Send JSON" }, requestId: ctx.state.requestId };
      return;
    }
    await next();
  });
  app.use(
    session(
      {
        key: "bf.sid",
        maxAge: config.sessionTtlMs,
        httpOnly: true,
        sameSite: "strict",
        secure: config.secureCookies,
        signed: true,
        rolling: true,
        store: sessions,
      },
      app,
    ),
  );
  app.use(bodyParser({ enableTypes: ["json"], jsonLimit: "100kb" }));
  app.use(staticWebApp(config.webDist));

  const probes = probeRoutes();
  const bff = bffRoutes(config);
  app.use(probes.routes());
  app.use(bff.routes()).use(bff.allowedMethods());
  return app;
}
