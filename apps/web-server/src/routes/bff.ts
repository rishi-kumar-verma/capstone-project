import Router from "@koa/router";
import type { Context } from "koa";
import { LoginResponse } from "@brokerflow/api-contracts";
import type { BffConfig } from "../config.js";
import {
  callGateway,
  parseExperiments,
  toSession,
  withFreshToken,
  type GatewayRequest,
  type GatewayResponse,
  type TokenRefresher,
} from "../gateway-client.js";
import type { SessionData } from "../session.js";

export interface BffRouteDeps {
  config: BffConfig;
  refresher: TokenRefresher;
  now: () => number;
}

function unauthorized(ctx: Context) {
  ctx.status = 401;
  ctx.body = { error: { code: "unauthorized", message: "Please sign in" }, requestId: ctx.state.requestId };
}

function passThrough(ctx: Context, res: GatewayResponse) {
  ctx.status = res.status;
  if (res.body !== undefined) ctx.body = res.body;
}

export function bffRoutes({ config, refresher, now }: BffRouteDeps): Router {
  const router = new Router({ prefix: "/bff" });

  const gateway = (ctx: Context) => (path: string, req: GatewayRequest) =>
    callGateway(
      config.gatewayUrl,
      path,
      { ...req, requestId: ctx.state.requestId as string, correlationId: ctx.state.correlationId as string },
      config.gatewayTimeoutMs,
    );

  /** A gateway call as the signed-in user, with transparent token refresh. Answers 401 when that fails. */
  const forUser = async (ctx: Context, path: string, req: GatewayRequest = {}) => {
    const call = gateway(ctx);
    const res = await withFreshToken(ctx, { refresher, now, call }, (token) => call(path, { ...req, token }));
    if (!res) unauthorized(ctx);
    return res;
  };

  router.post("/login", async (ctx) => {
    const res = await gateway(ctx)("/api/v3/auth/login", { method: "POST", body: ctx.request.body ?? {} });
    if (res.status !== 200) return passThrough(ctx, res);
    const parsed = LoginResponse.safeParse(res.body);
    if (!parsed.success) {
      ctx.status = 502;
      ctx.body = { error: { code: "bad_gateway", message: "Unexpected sign-in response" }, requestId: ctx.state.requestId };
      return;
    }
    const session = toSession(parsed.data, now());
    ctx.session = session as never;
    // A new session id at sign-in, so an id planted before sign-in is worthless (session fixation).
    await ctx.session!.regenerate();
    ctx.body = { user: session.user, permissions: session.permissions };
  });

  router.post("/logout", async (ctx) => {
    const session = ctx.session as unknown as Partial<SessionData> | null;
    if (session?.refreshToken) {
      // Best effort: the local session ends even when the gateway cannot be reached.
      await gateway(ctx)("/api/v3/auth/logout", { method: "POST", body: { refreshToken: session.refreshToken } }).catch(() => undefined);
    }
    ctx.session = null;
    ctx.status = 204;
  });

  router.get("/flags", (ctx) => {
    ctx.body = config.flags;
  });

  // Everything the React app needs for the signed-in user: SessionView.
  router.get("/session", async (ctx) => {
    const res = await forUser(ctx, "/api/v3/me");
    if (!res) return;
    if (res.status !== 200) return passThrough(ctx, res);
    const me = res.body as { user: unknown; permissions: unknown; experiments?: Record<string, string> };
    ctx.body = { user: me.user, permissions: me.permissions, flags: config.flags, experiments: me.experiments ?? {} };
  });

  // Composition: one call for the transaction page (transaction + flags + experiment assignments).
  router.get("/views/transaction/:id", async (ctx) => {
    const res = await forUser(ctx, `/api/v3/transactions/${encodeURIComponent(ctx.params.id!)}`);
    if (!res) return;
    ctx.status = res.status;
    ctx.body =
      res.status === 200
        ? { transaction: res.body, flags: config.flags, experiments: parseExperiments(res.headers.get("x-experiments")) }
        : res.body;
  });

  // APIv3 pass-through for the signed-in user.
  router.all("/api/{*path}", async (ctx) => {
    const path = ctx.path.slice("/bff/api".length);
    const res = await forUser(ctx, `/api/v3${path}${ctx.search}`, {
      method: ctx.method,
      body: ["GET", "HEAD"].includes(ctx.method) ? undefined : (ctx.request.body ?? {}),
      idempotencyKey: ctx.get("Idempotency-Key") || undefined,
    });
    if (!res) return;
    const experiments = res.headers.get("x-experiments");
    if (experiments) ctx.set("X-Experiments", experiments);
    passThrough(ctx, res);
  });

  return router;
}
