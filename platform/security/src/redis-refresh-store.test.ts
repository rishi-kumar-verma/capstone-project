import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import { containersDisabled, startRedis, type StartedService } from "@brokerflow/observability/testing";
import { Redis } from "ioredis";
import { RedisRefreshStore } from "./redis-refresh-store.js";
import { RefreshTokenReuse, RefreshTokens } from "./refresh-tokens.js";

(containersDisabled ? describe.skip : describe)("RedisRefreshStore against Redis 7", () => {
  let redisService: StartedService;
  let redis: Redis;
  let store: RedisRefreshStore;

  beforeAll(async () => {
    redisService = await startRedis();
    redis = new Redis(redisService.url);
    store = new RedisRefreshStore(redis);
  });

  afterAll(async () => {
    redis?.disconnect();
    await redisService?.stop();
  });

  const record = (expiresAt = Date.now() + 60_000) => ({ userId: "u-1", familyId: "f-1", expiresAt, rotated: false });

  test("put and get round-trip a record under bf:rt:<hash>", async () => {
    await store.put("hash-a", record());
    await expect(store.get("hash-a")).resolves.toMatchObject({ userId: "u-1", familyId: "f-1", rotated: false });
    expect(await redis.exists("bf:rt:hash-a")).toBe(1);
  });

  test("records expire with the family", async () => {
    await store.put("hash-ttl", record(Date.now() + 60_000));
    const ttl = await redis.pttl("bf:rt:hash-ttl");
    expect(ttl).toBeGreaterThan(55_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  test("an already-expired record is not stored", async () => {
    await store.put("hash-old", record(Date.now() - 1));
    await expect(store.get("hash-old")).resolves.toBeUndefined();
  });

  test("markRotated succeeds exactly once, even when raced", async () => {
    await store.put("hash-race", record());
    const results = await Promise.all(Array.from({ length: 10 }, () => store.markRotated("hash-race")));
    expect(results.filter(Boolean)).toHaveLength(1);
    await expect(store.get("hash-race")).resolves.toMatchObject({ rotated: true });
  });

  test("markRotated on a missing record is false", async () => {
    await expect(store.markRotated("missing")).resolves.toBe(false);
  });

  test("revoking a family is visible to every reader", async () => {
    await expect(store.isFamilyRevoked("f-revoke")).resolves.toBe(false);
    await store.revokeFamily("f-revoke");
    await expect(new RedisRefreshStore(redis).isFamilyRevoked("f-revoke")).resolves.toBe(true);
  });

  test("works end to end with RefreshTokens, including reuse detection", async () => {
    const tokens = new RefreshTokens(store, 3600);
    const first = await tokens.issue("u-9");
    const second = await tokens.rotate(first);
    await expect(tokens.rotate(first)).rejects.toBeInstanceOf(RefreshTokenReuse);
    await expect(tokens.rotate(second.token)).rejects.toThrow();
  });
});
