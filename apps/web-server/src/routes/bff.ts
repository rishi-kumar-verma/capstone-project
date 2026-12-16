import Router from "@koa/router";
import type { Context } from "koa";
import { FILE_TOO_LARGE, LoginResponse, MAX_DOCUMENT_BYTES } from "@brokerflow/api-contracts";
import { BodyTooLargeError, readBody } from "@brokerflow/observability";
import type { BffConfig } from "../config.js";
import {
  callGateway,
  openDocument,
  parseExperiments,
  toSession,
  withFreshToken,
  type GatewayRequest,
  type GatewayResponse,
  type TokenRefresher,
} from "../gateway-client.js";
import type { SessionData, SessionStore } from "../session.js";

export interface BffRouteDeps {
  config: BffConfig;
  sessions: SessionStore;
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

/** The headers a document keeps on its way to the browser. The gateway decides their values. */
const DOCUMENT_HEADERS = ["Content-Type", "Content-Length", "Content-Disposition", "X-Content-Type-Options", "Cache-Control"];

/** The gateway's path for a /bff/api request, with its query string. */
const apiPath = (ctx: Context) => `/api/v3${ctx.path.slice("/bff/api".length)}${ctx.search}`;

export function bffRoutes({ config, sessions, refresher, now }: BffRouteDeps): Router {
  const router = new Router({ prefix: "/bff" });

  const traced = (ctx: Context, req: GatewayRequest): GatewayRequest => ({
    ...req,
    requestId: ctx.state.requestId as string,
    correlationId: ctx.state.correlationId as string,
  });
  const gateway = (ctx: Context) => (path: string, req: GatewayRequest) =>
    callGateway(config.gatewayUrl, path, traced(ctx, req), req.file ? config.gatewayFileTimeoutMs : config.gatewayTimeoutMs);

  /** A gateway call as the signed-in user, with transparent token refresh. Answers 401 when that fails. */
  const asUser = async <T extends GatewayResponse>(ctx: Context, run: (token: string) => Promise<T>) => {
    const res = await withFreshToken(ctx, { sessions, idleMs: config.sessionIdleMs, refresher, now, call: gateway(ctx) }, run);
    if (!res) unauthorized(ctx);
    return res;
  };
  const forUser = (ctx: Context, path: string, req: GatewayRequest = {}) => asUser(ctx, (token) => gateway(ctx)(path, { ...req, token }));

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

  // An upload's body is the file itself (ADR-011); app.ts lets only the three document types this far. It is kept
  // until the gateway answers, so that it can be sent again after a token refresh.
  router.post("/api/transactions/:id/documents", async (ctx) => {
    if (!(ctx.session as unknown as Partial<SessionData> | null)?.accessToken) return unauthorized(ctx);
    let content: Buffer;
    try {
      content = await readBody(ctx.req, MAX_DOCUMENT_BYTES);
    } catch (err) {
      if (!(err instanceof BodyTooLargeError)) throw err;
      ctx.status = 413;
      ctx.body = { error: { code: "file_too_large", message: FILE_TOO_LARGE }, requestId: ctx.state.requestId };
      return;
    }
    const file = { content, contentType: ctx.get("Content-Type"), name: ctx.get("X-File-Name") };
    const res = await forUser(ctx, apiPath(ctx), { method: "POST", file });
    if (res) passThrough(ctx, res);
  });

  router.get("/api/transactions/:id/documents/:documentId/content", async (ctx) => {
    const res = await asUser(ctx, (token) => openDocument(config.gatewayUrl, apiPath(ctx), traced(ctx, { token }), config.gatewayFileTimeoutMs));
    if (!res) return;
    if (!res.content) return passThrough(ctx, res);
    ctx.body = res.content;
    for (const name of DOCUMENT_HEADERS) {
      const value = res.headers.get(name);
      if (value) ctx.set(name, value);
    }
  });

  // APIv3 pass-through for the signed-in user.
  router.all("/api/{*path}", async (ctx) => {
    const res = await forUser(ctx, apiPath(ctx), {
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
