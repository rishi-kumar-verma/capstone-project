import { beforeEach, describe, expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
import { InvalidRefreshToken, RefreshTokenReuse, RefreshTokens } from "./refresh-tokens.js";
import { MemoryRefreshStore } from "./refresh-store.js";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

describe("RefreshTokens", () => {
  let now: number;
  let store: MemoryRefreshStore;
  let tokens: RefreshTokens;

  beforeEach(() => {
    now = Date.UTC(2027, 0, 1);
    store = new MemoryRefreshStore();
    tokens = new RefreshTokens(store, 3600, () => now);
  });

  test("issues long random URL-safe tokens", async () => {
    const a = await tokens.issue("u-1");
    const b = await tokens.issue("u-1");
    expect(a).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(a).not.toBe(b);
  });

  test("stores only the SHA-256 of a token, never the token itself", async () => {
    const token = await tokens.issue("u-1");
    expect(store.keys()).toEqual([sha256(token)]);
    expect(JSON.stringify([...store.records()])).not.toContain(token);
  });

  test("rotation returns a new token for the same user and retires the old one", async () => {
    const first = await tokens.issue("u-1");
    const rotated = await tokens.rotate(first);
    expect(rotated.userId).toBe("u-1");
    expect(rotated.token).not.toBe(first);
    const again = await tokens.rotate(rotated.token);
    expect(again.userId).toBe("u-1");
  });

  test("reusing a rotated token revokes the whole family, including the newest token", async () => {
    const first = await tokens.issue("u-1");
    const second = await tokens.rotate(first);
    await expect(tokens.rotate(first)).rejects.toEqual(expect.objectContaining({ name: "RefreshTokenReuse", userId: "u-1" }));
    await expect(tokens.rotate(second.token)).rejects.toBeInstanceOf(InvalidRefreshToken);
  });

  test("other families are not affected by a reuse", async () => {
    const mine = await tokens.issue("u-1");
    const other = await tokens.issue("u-1");
    await tokens.rotate(mine);
    await expect(tokens.rotate(mine)).rejects.toBeInstanceOf(RefreshTokenReuse);
    await expect(tokens.rotate(other)).resolves.toMatchObject({ userId: "u-1" });
  });

  test("an expired token is invalid", async () => {
    const token = await tokens.issue("u-1");
    now += 3600 * 1000;
    await expect(tokens.rotate(token)).rejects.toBeInstanceOf(InvalidRefreshToken);
  });

  test("an unknown token is invalid", async () => {
    await expect(tokens.rotate("not-a-real-token")).rejects.toBeInstanceOf(InvalidRefreshToken);
  });

  test("revoke ends the family", async () => {
    const first = await tokens.issue("u-1");
    const second = await tokens.rotate(first);
    await expect(tokens.revoke(second.token)).resolves.toBe("u-1");
    await expect(tokens.rotate(second.token)).rejects.toBeInstanceOf(InvalidRefreshToken);
  });

  test("revoking an unknown token is a no-op", async () => {
    await expect(tokens.revoke("unknown")).resolves.toBeUndefined();
  });

  test("the rotated token keeps the family's original expiry window", async () => {
    const first = await tokens.issue("u-1");
    now += 30 * 60 * 1000;
    const second = await tokens.rotate(first);
    now += 31 * 60 * 1000; // 61 minutes after the first issue: past the 60-minute family window
    await expect(tokens.rotate(second.token)).rejects.toBeInstanceOf(InvalidRefreshToken);
  });
});
