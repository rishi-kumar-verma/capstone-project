// A fake API gateway for tests: real HTTP, rotating tokens, and switches to simulate expiry and failures.
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { bodyParser } from "@koa/bodyparser";
import Router from "@koa/router";
import Koa from "koa";
import request from "supertest";
import { readBody, type Logger } from "@brokerflow/observability";
import { createApp } from "./app.js";
import { loadConfig, type BffConfig } from "./config.js";
import { MemorySessionStore, type SessionStore } from "./session.js";

export const USER = { id: "u-coordinator", username: "coordinator", name: "Casey", email: "coordinator@brokerflow.example", role: "coordinator" };
export const PERMISSIONS = { "transaction:read": "all", "transaction:create": "all", "milestone:complete": "all" };

/** What the fake gateway answers for any document's content. */
export const DOCUMENT = Buffer.from("%PDF-1.4\n\u0000\u0001ÿ\n%%EOF\n", "latin1");

/** The header it names that document with, "José Müller.pdf", as the real gateway writes it. */
export const DOCUMENT_NAME = "inline; filename=\"Jos? M?ller.pdf\"; filename*=UTF-8''Jos%C3%A9%20M%C3%BCller.pdf";

/** What the fake gateway answers for the document "big": more than a socket buffers, for a browser that reads slowly. */
export const BIG = Buffer.alloc(8 * 1024 * 1024, "A");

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
  /** The refresh token the gateway would rotate next; others are refused. A used one ends its whole family, as at the real gateway. */
  validRefresh: Set<string>;
  /** Set to false to make every refresh fail. */
  refreshWorks: boolean;
  /** Milliseconds the refresh endpoint waits before answering. */
  refreshDelayMs: number;
  /** Milliseconds an upload, and a document's content, wait before answering. */
  fileDelayMs: number;
  /** While set, GET /transactions and an upload answer only once this resolves: a request still in flight. */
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
    fileDelayMs: 0,
  };
  /** Which sign-in each refresh token comes from. */
  const families = new Map<string, number>();
  const issue = (family = issued + 1) => {
    issued += 1;
    const accessToken = `at-${issued}`;
    const refreshToken = `rt-${issued}`;
    state.validAccess.add(accessToken);
    state.validRefresh.add(refreshToken);
    families.set(refreshToken, family);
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
    if (families.has(refreshToken) && !state.validRefresh.has(refreshToken)) {
      for (const token of state.validRefresh) if (families.get(token) === families.get(refreshToken)) state.validRefresh.delete(token);
    }
    if (!state.refreshWorks || !state.validRefresh.delete(refreshToken)) {
      ctx.status = 401;
      ctx.body = { error: { code: "invalid_refresh_token", message: "Invalid or expired refresh token" } };
      return;
    }
    ctx.body = issue(families.get(refreshToken));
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
  router.post("/api/v3/transactions/:id/documents", async (ctx) => {
    const content = await readBody(ctx.req);
    await state.hold;
    await new Promise((r) => setTimeout(r, state.fileDelayMs));
    ctx.body = { type: ctx.get("Content-Type"), name: ctx.get("X-File-Name"), content: content.toString("base64") };
  });
  router.get("/api/v3/transactions/:id/documents/:documentId/content", async (ctx) => {
    await new Promise((r) => setTimeout(r, state.fileDelayMs));
    if (ctx.params.documentId === "missing") {
      ctx.status = 404;
      ctx.body = { error: { code: "not_found", message: "document missing not found" } };
      return;
    }
    if (ctx.params.documentId === "stalls" || ctx.params.documentId === "cut") {
      // Promises 1000 bytes and sends a few: then nothing ("stalls"), or the connection dropped ("cut").
      ctx.respond = false;
      ctx.res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": "1000" });
      ctx.res.write(DOCUMENT);
      if (ctx.params.documentId === "cut") setTimeout(() => ctx.res.destroy(), 50);
      return;
    }
    if (ctx.params.documentId === "big") {
      ctx.type = "application/pdf";
      ctx.body = BIG;
      return;
    }
    ctx.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": DOCUMENT_NAME,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "X-Internal": "not for the browser",
    });
    ctx.body = DOCUMENT;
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

/** A logger that keeps what it is given, errors with their own fields and buffers as text, so a test can look for what must not be there. */
export function collectingLogger(): { logger: Logger; lines: string[] } {
  const lines: string[] = [];
  const keep = (...args: unknown[]) => {
    lines.push(
      JSON.stringify(args, (_key, value: unknown) => {
        if (value instanceof Error) return { ...value, name: value.name, message: value.message, stack: value.stack };
        // A Buffer reaches the replacer already as { type, data }: written out as the text it holds.
        const bytes = value as { type?: string; data?: number[] } | null;
        return bytes?.type === "Buffer" && Array.isArray(bytes.data) ? Buffer.from(bytes.data).toString("latin1") : value;
      }),
    );
  };
  const logger = { trace: keep, debug: keep, info: keep, warn: keep, error: keep, fatal: keep };
  return { logger: logger as unknown as Logger, lines };
}

/** A browser (cookie jar) against a web server; clock is an injectable epoch-ms clock. */
export function browser(config: BffConfig, clock?: { now: number }, sessions: SessionStore = new MemorySessionStore()) {
  const now = clock ? () => clock.now : undefined;
  return request.agent(createApp({ config, sessions, now }).callback());
}

export async function signedIn(config: BffConfig, clock?: { now: number }, sessions?: SessionStore) {
  const b = browser(config, clock, sessions);
  const res = await b.post("/bff/login").send({ username: "coordinator", password: "pw" });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return { b, res };
}
