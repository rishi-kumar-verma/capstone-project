import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { TokenRefresher } from "./gateway-client.js";
import { MemorySessionStore } from "./session.js";
import { DOCUMENT, makeConfig, PERMISSIONS, signedIn, startFakeGateway, USER, type FakeGateway } from "./test-gateway.js";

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

/** The session cookie and its signature, as the browser sends them back. */
const cookieOf = (signIn: { headers: Record<string, unknown> }) =>
  (signIn.headers["set-cookie"] as string[]).map((c) => c.split(";")[0]).join("; ");
/** The key the session is stored under. */
const keyOf = (cookie: string) => /bf\.sid=([^;]+)/.exec(cookie)![1]!;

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

  it("shares a refresh for 90 seconds: a refresh (10 s), a file call and its retry (30 s each) fit in", async () => {
    let now = SIGN_IN;
    let calls = 0;
    const refresher = new TokenRefresher(() => now);
    const call = async () => {
      calls += 1;
      const body = { accessToken: `at-${calls}`, refreshToken: `rt-${calls}`, expiresIn: 900, user: { ...USER, permissions: PERMISSIONS } };
      return { status: 200, body, headers: new Headers() };
    };
    const first = await refresher.refresh("rt-0", call);
    now += 90_000;
    expect(await refresher.refresh("rt-0", call)).toEqual(first);
    now += 1;
    expect(await refresher.refresh("rt-0", call)).not.toEqual(first);
    expect(calls).toBe(2);
  });

  it("asks again after a refresh that never reached the gateway", async () => {
    const clock = { now: SIGN_IN };
    const config = makeConfig(gw.url);
    const { b } = await signedIn(config, clock);
    clock.now += 890 * 1000;
    config.gatewayUrl = "http://127.0.0.1:1";
    expect((await b.get("/bff/api/transactions")).status).toBe(502);
    config.gatewayUrl = gw.url;
    expect((await b.get("/bff/api/transactions")).status).toBe(200);
  });
});

// An upload's session is read before its body, and the body can take minutes. Meanwhile the same browser goes on.
describe("a request that outlasts a token refresh", () => {
  const UPLOAD = "/bff/api/transactions/t-1/documents";
  /** Longer than a refresh result is shared, so only the stored session can tell a request about it. */
  const PAST_SHARING = 100 * 1000;

  /** A signed-in browser, with the clock and the session store in the test's hands. */
  async function open() {
    const clock = { now: SIGN_IN };
    const sessions = new MemorySessionStore();
    const { b, res } = await signedIn(makeConfig(gw.url), clock, sessions);
    gw.seen.length = 0;
    return { b, clock, sessions, key: keyOf(cookieOf(res)) };
  }

  /** Sends half an upload and waits until the web server has read its session. The returned function sends the rest. */
  async function startUpload({ b, sessions }: Awaited<ReturnType<typeof open>>) {
    const read = jest.spyOn(sessions, "get");
    const req = b.post(`${UPLOAD}?item=loan_approval`).set({ "Content-Type": "application/pdf", "X-File-Name": "deal.pdf" });
    req.write(DOCUMENT.subarray(0, 8));
    while (read.mock.calls.length === 0) await new Promise((r) => setTimeout(r, 5));
    read.mockRestore();
    return async () => {
      req.write(DOCUMENT.subarray(8));
      return await req;
    };
  }

  /** Makes the fake gateway keep uploads and the list of transactions waiting until the returned function is called. */
  function holdAnswers() {
    let release!: () => void;
    gw.hold = new Promise((r) => (release = r));
    return release;
  }

  const refreshes = () => gw.calls("/api/v3/auth/refresh").map((s) => (s.body as { refreshToken: string }).refreshToken);
  const uploads = () => gw.calls("/api/v3/transactions/t-1/documents").map((s) => s.auth);

  it("an upload takes the tokens another request has stored, instead of presenting a used refresh token", async () => {
    const tab = await open();
    const finish = await startUpload(tab);
    tab.clock.now += 890 * 1000;
    expect((await tab.b.get("/bff/session")).status).toBe(200); // this one refreshes
    tab.clock.now += PAST_SHARING;

    const res = await finish();
    expect(res.status).toBe(200);
    expect(res.body.content).toBe(DOCUMENT.toString("base64"));
    expect(uploads()).toHaveLength(1);
    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(refreshes()).toHaveLength(1);
  });

  it("an upload refused with 401 tries again with the stored tokens", async () => {
    const tab = await open();
    const finish = await startUpload(tab);
    gw.validAccess.clear();
    expect((await tab.b.get("/bff/session")).status).toBe(200); // this one refreshes
    tab.clock.now += PAST_SHARING;

    const res = await finish();
    expect(res.status).toBe(200);
    expect(res.body.content).toBe(DOCUMENT.toString("base64"));
    expect(uploads()).toHaveLength(2);
    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(refreshes()).toHaveLength(1);
  });

  it("stored tokens that are due themselves are refreshed, not the ones the upload began with", async () => {
    const tab = await open();
    const finish = await startUpload(tab);
    tab.clock.now += 890 * 1000;
    await tab.b.get("/bff/session");
    tab.clock.now += 890 * 1000;

    expect((await finish()).status).toBe(200);
    expect(uploads()).toHaveLength(1);
    expect(refreshes()).toHaveLength(2);
    expect(new Set(refreshes()).size).toBe(2);
    expect((await tab.b.get("/bff/session")).status).toBe(200);
  });

  it("a request that ends later doesn't put its old tokens back", async () => {
    const tab = await open();
    const release = holdAnswers();
    const upload = tab.b.post(UPLOAD).set({ "Content-Type": "application/pdf", "X-File-Name": "deal.pdf" }).send(DOCUMENT).then((r) => r);
    await received("/api/v3/transactions/t-1/documents");
    tab.clock.now += 890 * 1000;
    expect((await tab.b.get("/bff/session")).status).toBe(200); // this one refreshes
    release();
    expect((await upload).status).toBe(200);

    tab.clock.now += PAST_SHARING;
    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(refreshes()).toHaveLength(1);
  });

  it("nor the ones it took from the store", async () => {
    const tab = await open();
    const finish = await startUpload(tab);
    tab.clock.now += 890 * 1000;
    await tab.b.get("/bff/session"); // refreshes: the upload will take these tokens
    const release = holdAnswers();
    const upload = finish();
    await received("/api/v3/transactions/t-1/documents");
    tab.clock.now += 890 * 1000;
    await tab.b.get("/bff/session"); // refreshes again
    release();
    expect((await upload).status).toBe(200);

    tab.clock.now += PAST_SHARING;
    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(refreshes()).toHaveLength(2);
  });

  it("tokens it refreshed itself are stored at once, and not again at its end", async () => {
    const tab = await open();
    tab.clock.now += 890 * 1000;
    const release = holdAnswers();
    const slow = tab.b.get("/bff/api/transactions").then((r) => r); // refreshes, then waits
    await received("/api/v3/transactions");
    tab.clock.now += PAST_SHARING;
    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(refreshes()).toHaveLength(1);

    tab.clock.now += 790 * 1000;
    await tab.b.get("/bff/session"); // refreshes again
    release();
    expect((await slow).status).toBe(200);
    tab.clock.now += PAST_SHARING;
    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(refreshes()).toHaveLength(2);
  });

  it("a signed-out user's upload gets 401, brings nothing back and leaves the next sign-in alone", async () => {
    const tab = await open();
    const finish = await startUpload(tab);
    expect((await tab.b.post("/bff/logout").send({})).status).toBe(204);
    expect((await tab.b.post("/bff/login").send({ username: "coordinator", password: "pw" })).status).toBe(200);
    tab.clock.now += 890 * 1000;

    const res = await finish();
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(uploads()).toHaveLength(0);
    expect(refreshes()).toHaveLength(0);

    expect((await tab.b.get("/bff/session")).status).toBe(200);
    expect(await tab.sessions.get(tab.key)).toBeUndefined();
  });
});

describe("session limits", () => {
  describe("the idle timeout", () => {
    const MINUTE = 60 * 1000;
    let wall: number;
    beforeEach(() => {
      wall = SIGN_IN;
      jest.spyOn(Date, "now").mockImplementation(() => wall);
    });
    afterEach(() => void jest.restoreAllMocks());

    /** The tokens' own clock stands still, so no request changes the session. */
    async function open() {
      const sessions = new MemorySessionStore();
      const { b, res } = await signedIn(makeConfig(gw.url), { now: SIGN_IN }, sessions);
      // Sent by hand: the browser would drop an expired cookie itself, and hide what the server thinks of it.
      const cookie = cookieOf(res);
      return { sessions, key: keyOf(cookie), status: async () => (await b.get("/bff/session").set("Cookie", cookie)).status };
    }

    it("is renewed by requests that change nothing, and ends an idle session", async () => {
      const { status } = await open();
      for (let i = 0; i < 4; i++) {
        wall += 29 * MINUTE;
        expect(await status()).toBe(200);
      }
      expect(gw.calls("/api/v3/auth/refresh")).toHaveLength(0);
      wall += 30 * MINUTE + 1;
      expect(await status()).toBe(401);
    });

    it("counts for a session an earlier version stored with its own end in it", async () => {
      const { sessions, key, status } = await open();
      const data = (await sessions.get(key)) as object;
      await sessions.set(key, { ...data, _expire: wall + 30 * MINUTE, _maxAge: 30 * MINUTE }, 30 * MINUTE + 10_000);
      for (let i = 0; i < 3; i++) {
        wall += 20 * MINUTE;
        expect(await status()).toBe(200);
      }
    });
  });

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
