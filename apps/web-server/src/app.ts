import { bodyParser } from "@koa/bodyparser";
import Koa from "koa";
import session from "koa-session";
import { DOCUMENT_TYPES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { correlationMiddleware, probeRoutes, requestIdMiddleware, type Logger, type ReadyCheck } from "@brokerflow/observability";
import type { BffConfig } from "./config.js";
import { isBffPath } from "./paths.js";
import { GatewayUnavailableError, TokenRefresher } from "./gateway-client.js";
import { bffRoutes } from "./routes/bff.js";
import type { SessionData, SessionStore } from "./session.js";
import { staticWebApp } from "./static.js";

export interface BffDeps {
  config: BffConfig;
  sessions: SessionStore;
  logger?: Logger;
  /** Readiness check for /readyz (Redis). */
  ready?: ReadyCheck;
  /** Clock in epoch milliseconds, for tests. */
  now?: () => number;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SESSION_COOKIE = "bf.sid";
/** The upload route, in every spelling the router takes: any case, with or without a final slash. */
const UPLOAD_PATH = /^\/bff\/api\/transactions\/[^/]+\/documents\/?$/i;

/** A body the parser refuses, answered as it says. The parser's own error carries the raw body, so it is never passed on. */
class RefusedBodyError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function refuseBody(err: Error): never {
  if ((err as { status?: number }).status === 413) throw new RefusedBodyError(413, "body_too_large", "The request body is too large.");
  throw new RefusedBodyError(400, "bad_request", "The request body isn't valid JSON.");
}

export function createApp({ config, sessions, logger, ready, now = Date.now }: BffDeps): Koa {
  const app = new Koa();
  app.keys = config.sessionKeys;
  app.proxy = true;

  app.use(requestIdMiddleware(logger));
  app.use(correlationMiddleware());
  app.use(async (ctx, next) => {
    try {
      await next();
      if (ctx.status === 404 && ctx.body === undefined && isBffPath(ctx.path)) {
        ctx.status = 404;
        ctx.body = { error: { code: "not_found", message: "Route not found" }, requestId: ctx.state.requestId };
      }
    } catch (err) {
      if (err instanceof RefusedBodyError) {
        ctx.status = err.status;
        ctx.body = { error: { code: err.code, message: err.message }, requestId: ctx.state.requestId };
        return;
      }
      const unavailable = err instanceof GatewayUnavailableError;
      if (!unavailable) logger?.error({ err, request_id: ctx.state.requestId }, "web-server request failed");
      ctx.status = unavailable ? 502 : 500;
      ctx.body = {
        error: unavailable
          ? { code: "gateway_unavailable", message: "The API gateway is unavailable" }
          : { code: "internal_error", message: "Unexpected error" },
        requestId: ctx.state.requestId,
      };
    }
  });
  // CSRF guard: with SameSite=Strict cookies, also require a type another site's form can't send for every
  // state-changing /bff call. That is JSON, or for an upload one of the document types (never multipart/form-data).
  app.use(async (ctx, next) => {
    if (isBffPath(ctx.path) && !SAFE_METHODS.has(ctx.method)) {
      const upload = ctx.method === "POST" && UPLOAD_PATH.test(ctx.path);
      if (!ctx.is(upload ? [...DOCUMENT_TYPES] : ["application/json"])) {
        ctx.status = 415;
        ctx.body = { error: { code: "unsupported_media_type", message: upload ? WRONG_FILE_TYPE : "Send JSON" }, requestId: ctx.state.requestId };
        return;
      }
    }
    await next();
  });
  app.use(
    session(
      {
        key: SESSION_COOKIE,
        // Idle timeout: each request renews it (rolling).
        maxAge: config.sessionIdleMs,
        rolling: true,
        httpOnly: true,
        sameSite: "strict",
        secure: config.secureCookies,
        signed: true,
        // Every request saves its session again when it finishes. One that is still in flight when the user
        // signs out must not undo that, so a session that came with the request is only ever updated. And one that
        // changed nothing only renews the idle timeout: another request may have stored newer tokens by now. (At
        // sign-in `changed` is false too, but the key is new.)
        store: {
          // The idle timeout is the store's own. koa-session keeps a second one in the data, which a renewal doesn't
          // move: it would end an active session.
          get: async (key: string) => {
            const data = (await sessions.get(key)) as object | undefined;
            return data && { ...data, _expire: undefined };
          },
          set: async (key: string, data: unknown, _maxAge: number | "session", options: { ctx?: Koa.Context; changed: boolean }) => {
            const ctx = options.ctx!; // koa-session always passes it; its types say optional
            const onlyIfExists = ctx.cookies.get(SESSION_COOKIE) === key;
            const exists =
              onlyIfExists && !options.changed
                ? await sessions.renew(key, config.sessionIdleMs)
                : await sessions.set(key, data, config.sessionIdleMs, { onlyIfExists });
            ctx.state.sessionEnded = !exists;
          },
          destroy: (key: string) => sessions.destroy(key),
        },
        // Once a session has ended its cookie is not sent again: the browser may hold the next sign-in's by now.
        externalKey: {
          get: (ctx: Koa.Context) => ctx.cookies.get(SESSION_COOKIE) ?? "",
          set: (ctx: Koa.Context, key: string) => {
            if (!ctx.state.sessionEnded) ctx.cookies.set(SESSION_COOKIE, key, ctx.sessionOptions);
          },
        },
      },
      app,
    ),
  );
  // Absolute limit: a session ends this long after sign-in, however active it is.
  app.use(async (ctx, next) => {
    const current = ctx.session as unknown as Partial<SessionData> | null;
    if (current?.createdAt && now() - current.createdAt >= config.sessionAbsoluteMs) ctx.session = null;
    await next();
  });
  app.use(bodyParser({ enableTypes: ["json"], jsonLimit: "100kb", onError: refuseBody }));
  app.use(staticWebApp(config.webDist));

  const probes = probeRoutes(ready);
  const bff = bffRoutes({ config, sessions, refresher: new TokenRefresher(now), now });
  app.use(probes.routes());
  app.use(bff.routes()).use(bff.allowedMethods());
  return app;
}
