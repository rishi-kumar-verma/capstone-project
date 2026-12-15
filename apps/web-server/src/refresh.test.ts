import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { makeConfig, signedIn, startFakeGateway, type FakeGateway } from "./test-gateway.js";

let gw: FakeGateway;
beforeAll(async () => {
  gw = await startFakeGateway();
});
afterAll(() => gw.close());
beforeEach(() => {
  gw.seen.length = 0;
  gw.refreshWorks = true;
  gw.refreshDelayMs = 0;
  gw.hold = undefined;
});

/** Resolves once the gateway has received a call to path, so the request is known to be in flight. */
async function received(path: string) {
  while (gw.calls(path).length === 0) await new Promise((r) => setTimeout(r, 5));
}

const SIGN_IN = Date.UTC(2027, 0, 4, 9, 0, 0);

describe("transparent token refresh", () => {
  it("refreshes before calling when the access token expires within a minute", async () => {
    const clock = { now: SIGN_IN };
    const { b } = await signedIn(makeConfig(gw.url), clock);
    clock.now += (900 - 50) * 1000; // 50 s left
    gw.seen.length = 0;

    const res = await b.get("/bff/api/transactions");
    expect(res.status).toBe(200);
    expect(gw.seen.map((s) => s.url)).toEqual(["/api/v3/auth/refresh", "/api/v3/transactions"]);
    expect(gw.seen[1]!.auth).not.toBe(gw.seen[0]!.auth);
  });

  it("does not refresh while the token is fresh", async () => {
    const clock = { now: SIGN_IN };
    const { b } = await signedIn(makeConfig(gw.url), clock);
    clock.now += 60 * 1000;
    gw.seen.length = 0;
    await b.get("/bff/api/transactions");
    expect(gw.calls("/api/v3/auth/refresh")).toHaveLength(0);
  });

  it("on a 401, refreshes once and retries exactly once", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear(); // the gateway no longer accepts the current access token
    gw.seen.length = 0;

    const res = await b.get("/bff/api/transactions");
    expect(res.status).toBe(200);
    expect(gw.seen.map((s) => s.url)).toEqual(["/api/v3/transactions", "/api/v3/auth/refresh", "/api/v3/transactions"]);

    // The refreshed tokens were saved: the next call uses them without refreshing again.
    gw.seen.length = 0;
    expect((await b.get("/bff/api/transactions")).status).toBe(200);
    expect(gw.calls("/api/v3/auth/refresh")).toHaveLength(0);
  });

  it("a failed refresh ends the session", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear();
    gw.refreshWorks = false;

    const res = await b.get("/bff/api/transactions");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
    gw.refreshWorks = true;
    expect((await b.get("/bff/session")).status).toBe(401);
  });

  it("a 401 even after a successful refresh ends the session", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear();
    const add = gw.validAccess.add.bind(gw.validAccess);
    gw.validAccess.add = () => gw.validAccess; // refreshed tokens are not accepted either
    try {
      expect((await b.get("/bff/api/transactions")).status).toBe(401);
    } finally {
      gw.validAccess.add = add;
    }
    expect((await b.get("/bff/session")).status).toBe(401);
  });

  it("concurrent requests share one refresh instead of each rotating the token", async () => {
    const clock = { now: SIGN_IN };
    const { b } = await signedIn(makeConfig(gw.url), clock);
    clock.now += 890 * 1000;
    gw.refreshDelayMs = 50;
    gw.seen.length = 0;

    const results = await Promise.all([b.get("/bff/api/transactions"), b.get("/bff/api/transactions"), b.get("/bff/session")]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(gw.calls("/api/v3/auth/refresh")).toHaveLength(1);
  });
});

describe("session limits", () => {
  it("a session ends 8 hours after sign-in even with activity", async () => {
    const clock = { now: SIGN_IN };
    const { b } = await signedIn(makeConfig(gw.url), clock);
    for (let hour = 1; hour < 8; hour++) {
      clock.now = SIGN_IN + hour * 3600 * 1000;
      expect((await b.get("/bff/session")).status).toBe(200);
    }
    clock.now = SIGN_IN + 8 * 3600 * 1000;
    expect((await b.get("/bff/session")).status).toBe(401);
  });

  it("logout calls the gateway logout with the refresh token, then ends the session", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.seen.length = 0;
    expect((await b.post("/bff/logout").send({})).status).toBe(204);
    expect(gw.calls("/api/v3/auth/logout")).toEqual([expect.objectContaining({ body: { refreshToken: expect.stringMatching(/^rt-\d+$/) } })]);
    expect((await b.get("/bff/session")).status).toBe(401);
  });

  it("logout still ends the local session when the gateway is down", async () => {
    const config = makeConfig(gw.url);
    const { b } = await signedIn(config);
    config.gatewayUrl = "http://127.0.0.1:1";
    expect((await b.post("/bff/logout").send({})).status).toBe(204);
    config.gatewayUrl = gw.url;
    expect((await b.get("/bff/session")).status).toBe(401);
  });
});

// Every request saves its session again when it finishes (rolling), also one that outlives the sign-out.
describe("a request still in flight at sign-out", () => {
  it("does not bring the session back", async () => {
    const { b, res } = await signedIn(makeConfig(gw.url));
    const oldCookie = (res.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
    gw.seen.length = 0;
    let release!: () => void;
    gw.hold = new Promise((r) => (release = r));
    const inFlight = b.get("/bff/api/transactions").then((r) => r);
    await received("/api/v3/transactions");

    expect((await b.post("/bff/logout").send({})).status).toBe(204);
    release();
    expect((await inFlight).status).toBe(200);

    expect((await b.get("/bff/session")).status).toBe(401);
    expect((await b.get("/bff/session").set("Cookie", oldCookie)).status).toBe(401);
  });

  it("does not bring the session back with tokens it was refreshing", async () => {
    const clock = { now: SIGN_IN };
    const { b, res } = await signedIn(makeConfig(gw.url), clock);
    const oldCookie = (res.headers["set-cookie"] as unknown as string[]).map((c) => c.split(";")[0]).join("; ");
    clock.now += 890 * 1000;
    gw.refreshDelayMs = 200;
    gw.seen.length = 0;
    const inFlight = b.get("/bff/api/transactions").then((r) => r);
    await received("/api/v3/auth/refresh");

    expect((await b.post("/bff/logout").send({})).status).toBe(204);
    await inFlight;

    expect((await b.get("/bff/session").set("Cookie", oldCookie)).status).toBe(401);
  });

  it("leaves the next sign-in's cookie alone", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.seen.length = 0;
    let release!: () => void;
    gw.hold = new Promise((r) => (release = r));
    const inFlight = b.get("/bff/api/transactions").then((r) => r);
    await received("/api/v3/transactions");
    const oldToken = gw.calls("/api/v3/transactions")[0]!.auth;

    await b.post("/bff/logout").send({});
    expect((await b.post("/bff/login").send({ username: "coordinator", password: "pw" })).status).toBe(200);
    release();
    expect((await inFlight).headers["set-cookie"]).toBeUndefined();

    expect((await b.get("/bff/session")).status).toBe(200);
    expect(gw.calls("/api/v3/me").at(-1)!.auth).not.toBe(oldToken);
  });
});
