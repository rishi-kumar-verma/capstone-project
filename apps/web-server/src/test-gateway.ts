// A fake API gateway for tests: real HTTP, rotating tokens, and switches to simulate expiry and failures.
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { bodyParser } from "@koa/bodyparser";
import Router from "@koa/router";
import Koa from "koa";
import request from "supertest";
import { createApp } from "./app.js";
import { loadConfig, type BffConfig } from "./config.js";
import { MemorySessionStore } from "./session.js";

export const USER = { id: "u-coordinator", username: "coordinator", name: "Casey", email: "coordinator@brokerflow.example", role: "coordinator" };
export const PERMISSIONS = { "transaction:read": "all", "transaction:create": "all", "milestone:complete": "all" };

export interface Seen {
  method: string;
  url: string;
  auth: string;
  requestId: string;
  correlationId: string;
  idempotencyKey: string;
  body: unknown;
}

export interface FakeGateway {
  url: string;
  seen: Seen[];
  /** Access tokens the gateway currently accepts; clear it to simulate expiry. */
  validAccess: Set<string>;
  /** The refresh token the gateway would rotate next; others are refused. */
  validRefresh: Set<string>;
  /** Set to false to make every refresh fail. */
  refreshWorks: boolean;
  /** Milliseconds the refresh endpoint waits before answering. */
  refreshDelayMs: number;
  /** While set, GET /transactions answers only once this resolves: a request still in flight. */
  hold?: Promise<void>;
  calls(path: string): Seen[];
  close(): Promise<void>;
}

export async function startFakeGateway(): Promise<FakeGateway> {
  let issued = 0;
  const state: Omit<FakeGateway, "url" | "close" | "calls"> = {
    seen: [],
    validAccess: new Set(),
    validRefresh: new Set(),
    refreshWorks: true,
    refreshDelayMs: 0,
  };
  const issue = () => {
    issued += 1;
    const accessToken = `at-${issued}`;
    const refreshToken = `rt-${issued}`;
    state.validAccess.add(accessToken);
    state.validRefresh.add(refreshToken);
    return { accessToken, refreshToken, expiresIn: 900, user: { ...USER, permissions: PERMISSIONS } };
  };
  const bearer = (ctx: Koa.Context) => ctx.get("Authorization").replace(/^Bearer /, "");

  const app = new Koa();
  const router = new Router();
  app.use(bodyParser());
  app.use(async (ctx, next) => {
    state.seen.push({
      method: ctx.method,
      url: ctx.url,
      auth: ctx.get("Authorization"),
      requestId: ctx.get("X-Request-Id"),
      correlationId: ctx.get("X-Correlation-Id"),
      idempotencyKey: ctx.get("Idempotency-Key"),
      body: ctx.request.body,
    });
    await next();
  });
  router.post("/api/v3/auth/login", (ctx) => {
    const { username, password } = ctx.request.body as { username: string; password: string };
    if (username === "malformed") {
      ctx.body = { token: "an old response shape" };
      return;
    }
    if (username === "coordinator" && password === "pw") {
      ctx.body = issue();
    } else {
      ctx.status = 401;
      ctx.body = { error: { code: "invalid_credentials", message: "Invalid username or password" } };
    }
  });
  router.post("/api/v3/auth/refresh", async (ctx) => {
    const { refreshToken } = ctx.request.body as { refreshToken: string };
    if (state.refreshDelayMs) await new Promise((r) => setTimeout(r, state.refreshDelayMs));
    if (!state.refreshWorks || !state.validRefresh.delete(refreshToken)) {
      ctx.status = 401;
      ctx.body = { error: { code: "invalid_refresh_token", message: "Invalid or expired refresh token" } };
      return;
    }
    ctx.body = issue();
  });
  router.post("/api/v3/auth/logout", (ctx) => {
    ctx.status = 204;
  });
  // Everything else needs a valid access token.
  router.use(async (ctx, next) => {
    if (!state.validAccess.has(bearer(ctx))) {
      ctx.status = 401;
      ctx.body = { error: { code: "unauthorized", message: "Invalid or expired token" } };
      return;
    }
    await next();
  });
  router.get("/api/v3/me", (ctx) => {
    ctx.body = { user: USER, permissions: PERMISSIONS, experiments: { "timeline-layout": "compact" } };
  });
  router.get("/api/v3/transactions", async (ctx) => {
    await state.hold;
    ctx.set("X-Experiments", "timeline-layout=compact");
    ctx.body = { items: [], page: { page: 1, pageSize: 20, total: 0 } };
  });
  router.post("/api/v3/transactions", (ctx) => {
    ctx.status = 201;
    ctx.body = { id: "t-new" };
  });
  router.post("/api/v3/transactions/t-1/milestones/m-1/complete", (ctx) => {
    ctx.status = 204;
  });
  router.get("/api/v3/transactions/:id", (ctx) => {
    ctx.set("X-Experiments", "timeline-layout=control");
    if (ctx.params.id === "missing") {
      ctx.status = 404;
      ctx.body = { error: { code: "not_found", message: "nope" } };
      return;
    }
    ctx.body = { id: ctx.params.id, milestones: [] };
  });
  app.use(router.routes());

  const server: Server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return Object.assign(state, {
    url,
    calls: (path: string) => state.seen.filter((s) => s.url.split("?")[0] === path),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  });
}

export function makeConfig(gatewayUrl: string, overrides: Record<string, string> = {}): BffConfig {
  return loadConfig({ SESSION_SECRET: "s".repeat(40), GATEWAY_URL: gatewayUrl, ...overrides });
}

/** A browser (cookie jar) against a web server; clock is an injectable epoch-ms clock. */
export function browser(config: BffConfig, clock?: { now: number }) {
  const now = clock ? () => clock.now : undefined;
  return request.agent(createApp({ config, sessions: new MemorySessionStore(), now }).callback());
}

export async function signedIn(config: BffConfig, clock?: { now: number }) {
  const b = browser(config, clock);
  const res = await b.post("/bff/login").send({ username: "coordinator", password: "pw" });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return { b, res };
}
