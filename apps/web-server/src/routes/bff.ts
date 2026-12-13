import Router from "@koa/router";
import type { Context } from "koa";
import type { BffConfig } from "../config.js";
import { callGateway, parseExperiments, type GatewayRequest } from "../gateway-client.js";
import type { SessionData } from "../session.js";

function session(ctx: Context): SessionData {
  return (ctx.session ?? {}) as SessionData;
}

function unauthorized(ctx: Context) {
  ctx.status = 401;
  ctx.body = { error: { code: "unauthorized", message: "Please sign in" }, requestId: ctx.state.requestId };
}

/** Calls the gateway for the signed-in user; drops the session when the gateway rejects its token. */
async function forUser(ctx: Context, config: BffConfig, path: string, req: GatewayRequest = {}) {
  const res = await callGateway(
    config.gatewayUrl,
    path,
    { ...req, token: session(ctx).token, requestId: ctx.state.requestId },
    config.gatewayTimeoutMs,
  );
  if (res.status === 401) ctx.session = null;
  return res;
}

export function bffRoutes(config: BffConfig): Router {
  const router = new Router({ prefix: "/bff" });

  router.post("/login", async (ctx) => {
    const res = await callGateway(
      config.gatewayUrl,
      "/api/v3/auth/login",
      { method: "POST", body: ctx.request.body ?? {}, requestId: ctx.state.requestId },
      config.gatewayTimeoutMs,
    );
    if (res.status !== 200) {
      ctx.status = res.status;
      ctx.body = res.body;
      return;
    }
    const { token, user } = res.body as Required<SessionData>;
    ctx.session = { token, user } as never;
    ctx.body = { user };
  });

  router.post("/logout", (ctx) => {
    ctx.session = null;
    ctx.status = 204;
  });

  router.get("/flags", (ctx) => {
    ctx.body = config.flags;
  });

  router.get("/session", (ctx) => {
    const { user } = session(ctx);
    if (!user) return unauthorized(ctx);
    ctx.body = { user, flags: config.flags };
  });

  // Composition: one call for the transaction page (transaction + flags + experiment assignments).
  router.get("/views/transaction/:id", async (ctx) => {
    if (!session(ctx).token) return unauthorized(ctx);
    const res = await forUser(ctx, config, `/api/v3/transactions/${encodeURIComponent(ctx.params.id!)}`);
    ctx.status = res.status;
    ctx.body =
      res.status === 200
        ? { transaction: res.body, flags: config.flags, experiments: parseExperiments(res.headers.get("x-experiments")) }
        : res.body;
  });

  // APIv3 pass-through for the signed-in user.
  router.all("/api/{*path}", async (ctx) => {
    if (!session(ctx).token) return unauthorized(ctx);
    const path = ctx.path.slice("/bff/api".length);
    const res = await forUser(ctx, config, `/api/v3${path}${ctx.search}`, {
      method: ctx.method,
      body: ["GET", "HEAD"].includes(ctx.method) ? undefined : (ctx.request.body ?? {}),
      idempotencyKey: ctx.get("Idempotency-Key") || undefined,
    });
    const experiments = res.headers.get("x-experiments");
    if (experiments) ctx.set("X-Experiments", experiments);
    ctx.status = res.status;
    if (res.body !== undefined) ctx.body = res.body;
  });

  return router;
}
