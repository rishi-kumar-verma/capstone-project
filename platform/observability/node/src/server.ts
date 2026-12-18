import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import Router from "@koa/router";
import Koa from "koa";
import type { Logger } from "./log.js";
import type { ReadyCheck } from "./health.js";
import { shutdownTelemetry } from "./telemetry.js";
import { thriftMiddleware, type ThriftProcessor } from "./thrift-server.js";

export function newRequestId(): string {
  return randomBytes(8).toString("hex");
}

/** Echo or create X-Request-Id and log one line per request (health probes excluded). */
export function requestIdMiddleware(logger?: Logger): Koa.Middleware {
  return async (ctx, next) => {
    const id = ctx.get("X-Request-Id") || newRequestId();
    ctx.state.requestId = id;
    ctx.set("X-Request-Id", id);
    const start = performance.now();
    try {
      await next();
    } finally {
      if (logger && ctx.path !== "/healthz") {
        logger.info(
          { request_id: id, method: ctx.method, path: ctx.path, status: ctx.status, ms: Math.round(performance.now() - start) },
          "request",
        );
      }
    }
  };
}

/** GET /healthz (process up) and GET /readyz (dependencies up). */
export function probeRoutes(ready?: ReadyCheck): Router {
  const router = new Router();
  router.get("/healthz", (ctx) => {
    ctx.body = { status: "ok" };
  });
  router.get("/readyz", async (ctx) => {
    try {
      await ready?.();
      ctx.body = { status: "ready" };
    } catch (err) {
      ctx.status = 503;
      ctx.body = { status: "unavailable", error: err instanceof Error ? err.message : String(err) };
    }
  });
  return router;
}

export interface ServiceAppOptions {
  processor: ThriftProcessor;
  ready?: ReadyCheck;
  logger?: Logger;
  /** The largest Thrift request accepted; larger ones answer 413. No limit by default. */
  maxBodyBytes?: number;
}

/** HTTP surface of a Thrift service: POST /thrift, GET /healthz, GET /readyz. */
export function createServiceApp(options: ServiceAppOptions): Koa {
  const app = new Koa();
  const router = probeRoutes(options.ready);
  router.post("/thrift", thriftMiddleware(options.processor, { maxBodyBytes: options.maxBodyBytes }));
  app.use(requestIdMiddleware(options.logger));
  app.use(router.routes()).use(router.allowedMethods());
  return app;
}

/** Listen and close gracefully on SIGTERM/SIGINT. */
export function listen(app: Koa, port: number, logger?: Logger, onClose?: () => Promise<void>): Server {
  // HOST limits the server to one address (127.0.0.1 when running without containers); unset, every interface.
  const host = process.env.HOST || undefined;
  const onListening = () => logger?.info({ port, host: host ?? "all interfaces" }, "listening");
  const server = host ? app.listen(port, host, onListening) : app.listen(port, onListening);
  const shutdown = () => {
    server.close(() => {
      void (onClose?.() ?? Promise.resolve())
        .then(shutdownTelemetry)
        .finally(() => process.exit(0));
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  return server;
}
