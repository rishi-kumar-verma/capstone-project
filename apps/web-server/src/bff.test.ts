import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bodyParser } from "@koa/bodyparser";
import Router from "@koa/router";
import Koa from "koa";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { createApp } from "./app.js";
import { loadConfig, type BffConfig } from "./config.js";
import { MemorySessionStore } from "./session.js";

const TOKEN = "jwt-token-for-coordinator";
let gateway: Server;
let gatewayUrl: string;
const seen: { auth?: string; requestId?: string; idempotencyKey?: string; body?: unknown; url?: string }[] = [];

beforeAll(async () => {
  const app = new Koa();
  const router = new Router();
  app.use(bodyParser());
  app.use(async (ctx, next) => {
    seen.push({
      auth: ctx.get("Authorization"),
      requestId: ctx.get("X-Request-Id"),
      idempotencyKey: ctx.get("Idempotency-Key"),
      body: ctx.request.body,
      url: ctx.url,
    });
    await next();
  });
  router.post("/api/v3/auth/login", (ctx) => {
    const { username, password } = ctx.request.body as { username: string; password: string };
    if (username === "coordinator" && password === "pw") {
      ctx.body = { token: TOKEN, expiresIn: 3600, user: { id: "u-coordinator", name: "Casey", role: "coordinator" } };
    } else {
      ctx.status = 401;
      ctx.body = { error: { code: "unauthorized", message: "Invalid username or password" } };
    }
  });
  router.get("/api/v3/transactions", (ctx) => {
    ctx.set("X-Experiments", "timeline-layout=compact");
    ctx.body = { items: [], page: { page: 1, pageSize: 20, total: 0 } };
  });
  router.post("/api/v3/transactions", (ctx) => {
    ctx.status = 201;
    ctx.body = { id: "d-new" };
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
  router.get("/api/v3/expired", (ctx) => {
    ctx.status = 401;
    ctx.body = { error: { code: "unauthorized", message: "Invalid or expired token" } };
  });
  app.use(router.routes());
  gateway = app.listen(0);
  await new Promise((resolve) => gateway.once("listening", resolve));
  gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => gateway.close(() => resolve())));

function makeConfig(overrides: Record<string, string> = {}): BffConfig {
  return loadConfig({ SESSION_SECRET: "s".repeat(40), GATEWAY_URL: gatewayUrl, ...overrides });
}

function agent(config = makeConfig()) {
  return request.agent(createApp({ config, sessions: new MemorySessionStore() }).callback());
}

async function loggedIn(config?: BffConfig) {
  const a = agent(config);
  const res = await a.post("/bff/login").send({ username: "coordinator", password: "pw" });
  expect(res.status).toBe(200);
  return { a, res };
}

describe("sessions", () => {
  it("keeps the token server-side and exposes only the user", async () => {
    const { a, res } = await loggedIn();
    expect(res.body).toEqual({ user: { id: "u-coordinator", name: "Casey", role: "coordinator" } });
    const cookies = String(res.headers["set-cookie"]);
    expect(cookies).toContain("httponly");
    expect(cookies.toLowerCase()).toContain("samesite=strict");
    expect(cookies).not.toContain(TOKEN);

    const session = await a.get("/bff/session");
    expect(session.body.user.role).toBe("coordinator");
    expect(session.body.flags.transactionTimeline).toBe(true);
  });

  it("passes gateway login failures through", async () => {
    const res = await agent().post("/bff/login").send({ username: "coordinator", password: "bad" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("logout destroys the session", async () => {
    const { a } = await loggedIn();
    expect((await a.post("/bff/logout").send({})).status).toBe(204);
    expect((await a.get("/bff/session")).status).toBe(401);
    expect((await a.get("/bff/api/transactions")).status).toBe(401);
  });

  it("requires JSON for state-changing requests (CSRF guard)", async () => {
    const res = await agent().post("/bff/login").type("form").send("username=coordinator&password=pw");
    expect(res.status).toBe(415);
  });
});

describe("api proxy", () => {
  it("rejects anonymous calls", async () => {
    const res = await agent().get("/bff/api/transactions");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("forwards with the bearer token, query string, request id and experiments", async () => {
    const { a } = await loggedIn();
    seen.length = 0;
    const res = await a.get("/bff/api/transactions?status=active&q=oak").set("X-Request-Id", "rid-1");
    expect(res.status).toBe(200);
    expect(res.headers["x-experiments"]).toBe("timeline-layout=compact");
    expect(seen[0]).toMatchObject({ auth: `Bearer ${TOKEN}`, requestId: "rid-1", url: "/api/v3/transactions?status=active&q=oak" });
  });

  it("forwards bodies and idempotency keys on POST", async () => {
    const { a } = await loggedIn();
    seen.length = 0;
    const res = await a.post("/bff/api/transactions").set("Idempotency-Key", "k-1").send({ office: "Downtown" });
    expect(res.status).toBe(201);
    expect(seen[0]).toMatchObject({ idempotencyKey: "k-1", body: { office: "Downtown" } });
  });

  it("drops the session when the gateway rejects the token", async () => {
    const { a } = await loggedIn();
    expect((await a.get("/bff/api/expired")).status).toBe(401);
    expect((await a.get("/bff/session")).status).toBe(401);
  });

  it("answers 502 when the gateway is unreachable", async () => {
    const config = makeConfig();
    const { a } = await loggedIn(config);
    config.gatewayUrl = "http://127.0.0.1:1";
    const res = await a.get("/bff/api/transactions");
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("gateway_unavailable");
  });
});

describe("composition and flags", () => {
  it("composes the transaction view with flags and experiments", async () => {
    const { a } = await loggedIn();
    const res = await a.get("/bff/views/transaction/d-1");
    expect(res.status).toBe(200);
    expect(res.body.transaction.id).toBe("d-1");
    expect(res.body.flags.milestoneEvidence).toBe(true);
    expect(res.body.experiments).toEqual({ "timeline-layout": "control" });
    expect((await a.get("/bff/views/transaction/missing")).status).toBe(404);
  });

  it("merges FLAGS_JSON over flags.json", async () => {
    const res = await agent(makeConfig({ FLAGS_JSON: '{"systemStatusPage":false,"beta":true}' })).get("/bff/flags");
    expect(res.body).toMatchObject({ transactionTimeline: true, systemStatusPage: false, beta: true });
  });
});

describe("static web app", () => {
  it("serves assets and falls back to index.html for client routes", async () => {
    const dist = mkdtempSync(join(tmpdir(), "bf-web-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><div id=root></div>");
    writeFileSync(join(dist, "assets", "app.js"), "console.log(1)");
    const a = agent(makeConfig({ WEB_DIST: dist }));

    expect((await a.get("/assets/app.js")).text).toContain("console.log");
    const page = await a.get("/transactions/123").set("Accept", "text/html");
    expect(page.status).toBe(200);
    expect(page.text).toContain("id=root");
    const unknownApi = await a.get("/bff/nope");
    expect(unknownApi.status).toBe(404);
    expect(unknownApi.body.error.code).toBe("not_found");
  });

  it("serves probes", async () => {
    expect((await agent().get("/healthz")).status).toBe(200);
  });
});

describe("store", () => {
  it("expires sessions after maxAge", async () => {
    const store = new MemorySessionStore();
    await store.set("k", { user: 1 }, 1);
    await new Promise((r) => setTimeout(r, 5));
    expect(await store.get("k")).toBeUndefined();
    await store.set("k2", { user: 2 }, 10_000);
    expect(await store.get("k2")).toEqual({ user: 2 });
    await store.destroy("k2");
    expect(await store.get("k2")).toBeUndefined();
  });
});
