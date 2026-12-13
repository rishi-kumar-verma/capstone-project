import { describe, expect, it } from "@jest/globals";
import { DEMO_USERS, gateway, login } from "./client.js";
import { demoPassword } from "./env.js";

describe("sign-in against the running gateway", () => {
  it.each(Object.entries(DEMO_USERS))("%s signs in as %s and sees their own profile", async (username, role) => {
    const session = await login(username);
    expect(session.user).toMatchObject({ username, role, email: `${username}@brokerflow.example` });
    expect(session.expiresIn).toBe(900);
    const me = await gateway("/me", { token: session.accessToken });
    expect(me.status).toBe(200);
    expect(me.body.user.username).toBe(username);
    expect(me.body.permissions).toEqual(session.user.permissions);
  });

  it("rejects a wrong password without saying which part was wrong", async () => {
    const res = await gateway("/auth/login", { body: { username: "coordinator", password: `${demoPassword()}-wrong` } });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("invalid_credentials");
    const unknown = await gateway("/auth/login", { body: { username: "nobody", password: "whatever" } });
    expect(unknown.body.error).toEqual(res.body.error);
  });

  it("refuses API calls without a token", async () => {
    expect((await gateway("/transactions")).status).toBe(401);
    expect((await gateway("/transactions", { token: "not-a-jwt" })).status).toBe(401);
  });
});

describe("refresh tokens", () => {
  it("rotate: each refresh returns a new pair", async () => {
    const first = await login("finance");
    const second = await gateway("/auth/refresh", { body: { refreshToken: first.refreshToken } });
    expect(second.status).toBe(200);
    expect(second.body.refreshToken).not.toBe(first.refreshToken);
    expect((await gateway("/me", { token: second.body.accessToken })).status).toBe(200);
  });

  it("reuse of a rotated token revokes the whole family", async () => {
    const first = await login("compliance");
    const second = await gateway("/auth/refresh", { body: { refreshToken: first.refreshToken } });
    const reused = await gateway("/auth/refresh", { body: { refreshToken: first.refreshToken } });
    expect(reused.status).toBe(401);
    expect(reused.body.error.code).toBe("refresh_token_reused");
    // The legitimate holder's newer token died with the family.
    const after = await gateway("/auth/refresh", { body: { refreshToken: second.body.refreshToken } });
    expect(after.status).toBe(401);
  });

  it("logout revokes the refresh token", async () => {
    const session = await login("office");
    expect((await gateway("/auth/logout", { body: { refreshToken: session.refreshToken } })).status).toBe(204);
    const res = await gateway("/auth/refresh", { body: { refreshToken: session.refreshToken } });
    expect(res.status).toBe(401);
  });
});
