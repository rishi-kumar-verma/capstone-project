import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { LoginResponse } from "@brokerflow/api-contracts";
import { authFor, config, login, makeApp, PASSWORD } from "./test-helpers.js";
import { DEMO_USERS } from "./auth/users.js";
import { loadConfig } from "./config.js";

describe("demo users", () => {
  test("one per role, with emails at brokerflow.example", () => {
    expect(DEMO_USERS.map((u) => [u.username, u.role])).toEqual([
      ["coordinator", "coordinator"],
      ["compliance", "compliance"],
      ["finance", "finance"],
      ["office", "office_manager"],
      ["broker", "managing_broker"],
      ["agent", "agent"],
      ["admin", "admin"],
    ]);
    for (const u of DEMO_USERS) expect(u.email).toBe(`${u.username}@brokerflow.example`);
  });
});

describe("login", () => {
  test("returns tokens and the user with permissions", async () => {
    const { app, audits } = makeApp();
    const res = await login(app, "broker");
    expect(res.status).toBe(200);
    const body = LoginResponse.parse(res.body);
    expect(body.expiresIn).toBe(900);
    expect(body.user).toMatchObject({ username: "broker", role: "managing_broker", email: "broker@brokerflow.example" });
    expect(body.user.permissions).toEqual({
      "transaction:read": "all",
      "system:health": "all",
      "audit:read": "all",
      "agent:read": "all",
      "license:verify": "all",
      "listing:read": "all",
      "listing:write": "all",
      "partner:read": "all",
      "commission:read": "all",
      "commission:approve": "all",
      "commission:plans": "all",
    });

    const me = await request(app).get("/api/v3/me").set("Authorization", `Bearer ${body.accessToken}`);
    expect(me.body.user.role).toBe("managing_broker");
    expect(audits()).toEqual([
      expect.objectContaining({ actorId: "u-broker", role: "managing_broker", action: "auth.login", outcome: "success", resourceType: "session", source: "gateway" }),
    ]);
  });

  test.each([
    ["wrong password", { username: "finance", password: "wrong" }],
    ["unknown user", { username: "nobody", password: PASSWORD }],
  ])("%s → 401 invalid_credentials, audited", async (_name, body) => {
    const { app, audits } = makeApp();
    const res = await request(app).post("/api/v3/auth/login").send(body);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("invalid_credentials");
    expect(audits()).toEqual([
      expect.objectContaining({ actorId: "anonymous", action: "auth.login", outcome: "failure", details: { username: body.username } }),
    ]);
    // Never record what was typed as a password.
    expect(JSON.stringify(audits())).not.toContain(body.password);
  });

  test("a malformed body → 400 with fields", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/api/v3/auth/login").send({ username: "finance" });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "password", message: expect.any(String) }]);
  });
});

describe("refresh and logout", () => {
  test("refresh rotates: a chain of refreshes works", async () => {
    const { app } = makeApp();
    const first = (await login(app, "coordinator")).body;
    const second = await request(app).post("/api/v3/auth/refresh").send({ refreshToken: first.refreshToken });
    expect(second.status).toBe(200);
    expect(LoginResponse.parse(second.body).user.username).toBe("coordinator");
    expect(second.body.refreshToken).not.toBe(first.refreshToken);
    const third = await request(app).post("/api/v3/auth/refresh").send({ refreshToken: second.body.refreshToken });
    expect(third.status).toBe(200);
  });

  test("replaying a used refresh token → 401 refresh_token_reused, and the newest token dies too", async () => {
    const { app, audits } = makeApp();
    const first = (await login(app, "coordinator")).body;
    const second = (await request(app).post("/api/v3/auth/refresh").send({ refreshToken: first.refreshToken })).body;

    const replay = await request(app).post("/api/v3/auth/refresh").send({ refreshToken: first.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe("refresh_token_reused");
    expect(audits()).toContainEqual(expect.objectContaining({ actorId: "u-coordinator", action: "auth.refresh", outcome: "failure" }));

    const newest = await request(app).post("/api/v3/auth/refresh").send({ refreshToken: second.refreshToken });
    expect(newest.status).toBe(401);
    expect(newest.body.error.code).toBe("invalid_refresh_token");
  });

  test("an unknown refresh token → 401 invalid_refresh_token", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/api/v3/auth/refresh").send({ refreshToken: "made-up" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("invalid_refresh_token");
    expect((await request(app).post("/api/v3/auth/refresh").send({})).status).toBe(400);
  });

  test("logout revokes the refresh token's family", async () => {
    const { app, audits } = makeApp();
    const tokens = (await login(app, "finance")).body;
    const out = await request(app).post("/api/v3/auth/logout").send({ refreshToken: tokens.refreshToken });
    expect(out.status).toBe(204);
    const after = await request(app).post("/api/v3/auth/refresh").send({ refreshToken: tokens.refreshToken });
    expect(after.status).toBe(401);
    expect(audits()).toContainEqual(expect.objectContaining({ actorId: "u-finance", action: "auth.logout", outcome: "success" }));
  });

  test("logout with an unknown token still answers 204", async () => {
    const { app } = makeApp();
    expect((await request(app).post("/api/v3/auth/logout").send({ refreshToken: "unknown" })).status).toBe(204);
  });
});

describe("access tokens", () => {
  test("a missing or bad bearer token → 401", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/v3/transactions")).status).toBe(401);
    expect((await request(app).get("/api/v3/transactions").set("Authorization", "Bearer nope")).status).toBe(401);
    expect((await request(app).get("/api/v3/transactions").set("Authorization", "Basic abc")).status).toBe(401);
  });

  test("an access token older than its TTL → 401", async () => {
    const clock = { now: Date.UTC(2027, 0, 1) };
    const { app } = makeApp({ clock });
    const auth = await authFor("coordinator", () => clock.now);
    expect((await request(app).get("/api/v3/me").set(auth)).status).toBe(200);
    clock.now += (config.accessTokenTtlSeconds + 1) * 1000;
    const res = await request(app).get("/api/v3/me").set(auth);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });
});

describe("configuration", () => {
  const base = { JWT_SECRET: "y".repeat(40), DEMO_USER_PASSWORD: "pw" };

  test("token lifetimes default to 15 minutes and 8 hours, and can be set", () => {
    expect(loadConfig(base)).toMatchObject({ accessTokenTtlSeconds: 900, refreshTokenTtlSeconds: 28800, appEnv: "development" });
    expect(loadConfig({ ...base, ACCESS_TOKEN_TTL: "60", REFRESH_TOKEN_TTL: "120" })).toMatchObject({
      accessTokenTtlSeconds: 60,
      refreshTokenTtlSeconds: 120,
    });
  });

  test("secrets are required", () => {
    expect(() => loadConfig({ DEMO_USER_PASSWORD: "pw" })).toThrow("JWT_SECRET");
    expect(() => loadConfig({ JWT_SECRET: "y".repeat(40) })).toThrow("DEMO_USER_PASSWORD");
  });

  test("production refuses dev-only secrets and requires Redis", () => {
    const dev = { JWT_SECRET: `dev-only-${"y".repeat(40)}`, DEMO_USER_PASSWORD: "dev-only-pw", REDIS_URL: "redis://r:6379" };
    expect(() => loadConfig({ ...dev, APP_ENV: "production" })).toThrow("JWT_SECRET, DEMO_USER_PASSWORD");
    expect(() => loadConfig({ ...base, APP_ENV: "production" })).toThrow("REDIS_URL");
    expect(loadConfig({ ...base, APP_ENV: "production", REDIS_URL: "redis://r:6379" }).redisUrl).toBe("redis://r:6379");
  });
});
