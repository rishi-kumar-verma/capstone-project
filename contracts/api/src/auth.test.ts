import { describe, expect, test } from "@jest/globals";
import permissions from "@brokerflow/security/permissions.json" with { type: "json" };
import { LoginRequest, LoginResponse, PERMISSIONS, RefreshRequest, ROLES, SessionView } from "./auth.js";

describe("auth schemas", () => {
  test("permission names match the security package's matrix", () => {
    expect([...PERMISSIONS].sort()).toEqual(Object.keys(permissions).sort());
    expect(ROLES).toHaveLength(7);
  });

  test("LoginRequest trims the username and requires both fields", () => {
    expect(LoginRequest.parse({ username: " agent ", password: "pw" })).toEqual({ username: "agent", password: "pw" });
    expect(LoginRequest.safeParse({ username: "", password: "pw" }).success).toBe(false);
    expect(LoginRequest.safeParse({ username: "agent" }).success).toBe(false);
  });

  test("RefreshRequest requires a token", () => {
    expect(RefreshRequest.safeParse({ refreshToken: "" }).success).toBe(false);
    expect(RefreshRequest.parse({ refreshToken: "abc" })).toEqual({ refreshToken: "abc" });
  });

  const user = { id: "u-agent", username: "agent", name: "Riley Agent", email: "agent@brokerflow.example", role: "agent" };

  test("LoginResponse carries tokens and the user with permissions", () => {
    const body = {
      accessToken: "a",
      refreshToken: "r",
      expiresIn: 900,
      user: { ...user, permissions: { "transaction:read": "own", "transaction:create": "own" } },
    };
    expect(LoginResponse.parse(body)).toEqual(body);
    expect(LoginResponse.safeParse({ ...body, user: { ...body.user, role: "root" } }).success).toBe(false);
    expect(LoginResponse.safeParse({ ...body, user: { ...body.user, permissions: { "transaction:read": "some" } } }).success).toBe(false);
  });

  test("SessionView is the user, permissions, flags and experiments", () => {
    const view = { user, permissions: { "transaction:read": "own" }, flags: { newTimeline: true }, experiments: { cta: "b" } };
    expect(SessionView.parse(view)).toEqual(view);
  });
});
