import { describe, expect, test } from "@jest/globals";
import { SignJWT } from "jose";
import { AccessTokens, type TokenUser } from "./access-tokens.js";

const SECRET = "test-secret-that-is-at-least-32-characters";
const user: TokenUser = {
  id: "u-agent",
  username: "agent",
  name: "Riley Agent",
  email: "agent@brokerflow.example",
  role: "agent",
};

describe("AccessTokens", () => {
  test("round trip keeps every claim", async () => {
    const tokens = new AccessTokens(SECRET);
    await expect(tokens.verify(await tokens.sign(user))).resolves.toEqual(user);
  });

  test("defaults to a 15-minute lifetime", () => {
    expect(new AccessTokens(SECRET).ttlSeconds).toBe(900);
  });

  test("an expired token is rejected", async () => {
    let now = Date.UTC(2027, 0, 1);
    const tokens = new AccessTokens(SECRET, 900, () => now);
    const token = await tokens.sign(user);
    now += 901 * 1000;
    await expect(tokens.verify(token)).rejects.toThrow();
  });

  test("a token signed with another key is rejected", async () => {
    const other = new AccessTokens("another-secret-that-is-also-32-characters");
    await expect(new AccessTokens(SECRET).verify(await other.sign(user))).rejects.toThrow();
  });

  test("a token for another audience is rejected", async () => {
    const forged = await new SignJWT({ role: "agent", username: "agent", name: "x", email: "x@y.z" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("u-agent")
      .setIssuer("brokerflow-gateway")
      .setAudience("someone-else")
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(SECRET));
    await expect(new AccessTokens(SECRET).verify(forged)).rejects.toThrow();
  });

  test("an unknown role is rejected", async () => {
    const forged = await new SignJWT({ role: "superuser", username: "x", name: "x", email: "x@y.z" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("u-x")
      .setIssuer("brokerflow-gateway")
      .setAudience("brokerflow")
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(SECRET));
    await expect(new AccessTokens(SECRET).verify(forged)).rejects.toThrow("invalid claims");
  });

  test("refuses a short secret", () => {
    expect(() => new AccessTokens("too-short")).toThrow("at least 32 characters");
  });
});
