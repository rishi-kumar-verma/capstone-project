import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { SessionView } from "@brokerflow/api-contracts";
import { loadConfig } from "./config.js";
import { MemorySessionStore } from "./session.js";
import { browser, makeConfig, PERMISSIONS, signedIn, startFakeGateway, USER, type FakeGateway } from "./test-gateway.js";

let gw: FakeGateway;
beforeAll(async () => {
  gw = await startFakeGateway();
});
afterAll(() => gw.close());
beforeEach(() => {
  gw.seen.length = 0;
});

describe("sessions", () => {
  it("keeps the tokens server-side and exposes only the user and permissions", async () => {
    const { b, res } = await signedIn(makeConfig(gw.url));
    expect(res.body).toEqual({ user: USER, permissions: PERMISSIONS });
    const cookies = String(res.headers["set-cookie"]);
    expect(cookies).toContain("httponly");
    expect(cookies.toLowerCase()).toContain("samesite=strict");
    expect(cookies).not.toMatch(/at-\d|rt-\d/);

    const session = await b.get("/bff/session");
    expect(session.status).toBe(200);
    const view = SessionView.parse(session.body);
    expect(view.user.role).toBe("coordinator");
    expect(view.permissions).toEqual(PERMISSIONS);
    expect(view.flags.transactionTimeline).toBe(true);
    expect(view.experiments).toEqual({ "timeline-layout": "compact" });
  });

  it("the session cookie expires after the 30-minute idle timeout", async () => {
    const { res } = await signedIn(makeConfig(gw.url));
    const sid = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("bf.sid="))!;
    const expires = Date.parse(/expires=([^;]+)/i.exec(sid)![1]!);
    expect(expires - Date.now()).toBeGreaterThan(29 * 60 * 1000);
    expect(expires - Date.now()).toBeLessThanOrEqual(30 * 60 * 1000);
  });

  it("signing in again issues a new session id (no fixation)", async () => {
    const { b, res } = await signedIn(makeConfig(gw.url));
    const first = String(res.headers["set-cookie"]);
    const again = await b.post("/bff/login").send({ username: "coordinator", password: "pw" });
    const sid = (header: string) => /bf\.sid=([^;]*)/.exec(header)?.[1];
    expect(sid(String(again.headers["set-cookie"]))).toBeTruthy();
    expect(sid(String(again.headers["set-cookie"]))).not.toBe(sid(first));
  });

  it("passes gateway login failures through", async () => {
    const res = await browser(makeConfig(gw.url)).post("/bff/login").send({ username: "coordinator", password: "bad" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("invalid_credentials");
  });

  it("requires JSON for state-changing requests (CSRF guard)", async () => {
    const res = await browser(makeConfig(gw.url)).post("/bff/login").type("form").send("username=coordinator&password=pw");
    expect(res.status).toBe(415);
  });

  it("anonymous /bff/session → 401", async () => {
    const res = await browser(makeConfig(gw.url)).get("/bff/session");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });
});

describe("api proxy", () => {
  it("rejects anonymous calls", async () => {
    const res = await browser(makeConfig(gw.url)).get("/bff/api/transactions");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("forwards with the bearer token, query string, request id, correlation id and experiments", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.seen.length = 0;
    const res = await b.get("/bff/api/transactions?status=active&q=oak").set("X-Request-Id", "rid-1").set("X-Correlation-Id", "corr-1");
    expect(res.status).toBe(200);
    expect(res.headers["x-experiments"]).toBe("timeline-layout=compact");
    expect(res.headers["x-correlation-id"]).toBe("corr-1");
    expect(gw.seen[0]).toMatchObject({
      auth: expect.stringMatching(/^Bearer at-\d+$/),
      requestId: "rid-1",
      correlationId: "corr-1",
      url: "/api/v3/transactions?status=active&q=oak",
    });
  });

  it("forwards bodies and idempotency keys on POST, and empty responses", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.seen.length = 0;
    const res = await b.post("/bff/api/transactions").set("Idempotency-Key", "k-1").send({ office: "Downtown" });
    expect(res.status).toBe(201);
    expect(gw.seen[0]).toMatchObject({ idempotencyKey: "k-1", body: { office: "Downtown" } });
    expect((await b.post("/bff/api/transactions/t-1/milestones/m-1/complete").send({})).status).toBe(204);
  });

  it("answers 502 when the gateway is unreachable", async () => {
    const config = makeConfig(gw.url);
    const { b } = await signedIn(config);
    config.gatewayUrl = "http://127.0.0.1:1";
    const res = await b.get("/bff/api/transactions");
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("gateway_unavailable");
  });

  it("answers 502 when the gateway's sign-in response has the wrong shape", async () => {
    const b = browser(makeConfig(gw.url));
    const res = await b.post("/bff/login").send({ username: "malformed", password: "pw" });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("bad_gateway");
    expect((await b.get("/bff/session")).status).toBe(401);
  });
});

describe("composition and flags", () => {
  it("composes the transaction view with flags and experiments", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await b.get("/bff/views/transaction/t-1");
    expect(res.status).toBe(200);
    expect(res.body.transaction.id).toBe("t-1");
    expect(res.body.flags.milestoneEvidence).toBe(true);
    expect(res.body.experiments).toEqual({ "timeline-layout": "control" });
    expect((await b.get("/bff/views/transaction/missing")).status).toBe(404);
    expect((await browser(makeConfig(gw.url)).get("/bff/views/transaction/t-1")).status).toBe(401);
  });

  it("merges FLAGS_JSON over flags.json", async () => {
    const res = await browser(makeConfig(gw.url, { FLAGS_JSON: '{"systemStatusPage":false,"beta":true}' })).get("/bff/flags");
    expect(res.body).toMatchObject({ transactionTimeline: true, systemStatusPage: false, beta: true });
  });
});

describe("static web app", () => {
  it("serves assets and falls back to index.html for client routes", async () => {
    const dist = mkdtempSync(join(tmpdir(), "bf-web-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<!doctype html><div id=root></div>");
    writeFileSync(join(dist, "assets", "app.js"), "console.log(1)");
    const a = browser(makeConfig(gw.url, { WEB_DIST: dist }));

    expect((await a.get("/assets/app.js")).text).toContain("console.log");
    const page = await a.get("/transactions/123").set("Accept", "text/html");
    expect(page.status).toBe(200);
    expect(page.text).toContain("id=root");
    const unknownApi = await a.get("/bff/nope");
    expect(unknownApi.status).toBe(404);
    expect(unknownApi.body.error.code).toBe("not_found");
  });

  it("serves probes", async () => {
    expect((await browser(makeConfig(gw.url)).get("/healthz")).status).toBe(200);
  });
});

describe("memory store", () => {
  it("expires sessions after maxAge", async () => {
    const store = new MemorySessionStore();
    await store.set("k", { user: 1 }, 1);
    await new Promise((r) => setTimeout(r, 5));
    expect(await store.get("k")).toBeUndefined();
    await store.set("k2", { user: 2 }, 10_000);
    expect(await store.get("k2")).toEqual({ user: 2 });
    await store.destroy("k2");
    expect(await store.get("k2")).toBeUndefined();
    await store.set("k3", { user: 3 }, "session");
    expect(await store.get("k3")).toEqual({ user: 3 });
  });
});

describe("configuration", () => {
  const base = { SESSION_SECRET: "s".repeat(40) };

  it("defaults: 30-minute idle, 8-hour absolute, development", () => {
    expect(loadConfig(base)).toMatchObject({ sessionIdleMs: 1_800_000, sessionAbsoluteMs: 28_800_000, appEnv: "development" });
  });

  it("requires a long session secret", () => {
    expect(() => loadConfig({ SESSION_SECRET: "short" })).toThrow("SESSION_SECRET");
  });

  it("production refuses dev-only secrets and requires Redis", () => {
    expect(() => loadConfig({ SESSION_SECRET: `dev-only-${"s".repeat(40)}`, APP_ENV: "production", REDIS_URL: "redis://r" })).toThrow(
      "SESSION_SECRET",
    );
    expect(() => loadConfig({ ...base, APP_ENV: "production" })).toThrow("REDIS_URL");
    expect(loadConfig({ ...base, APP_ENV: "production", REDIS_URL: "redis://r" }).redisUrl).toBe("redis://r");
  });
});
