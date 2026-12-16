import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import { Redis } from "ioredis";
import { containersDisabled, startRedis, type StartedService } from "@brokerflow/observability/testing";
import { RedisSessionStore } from "./session.js";

(containersDisabled ? describe.skip : describe)("RedisSessionStore against Redis 7", () => {
  let service: StartedService;
  let redis: Redis;
  let store: RedisSessionStore;

  beforeAll(async () => {
    service = await startRedis();
    redis = new Redis(service.url);
    store = new RedisSessionStore(redis);
  });
  afterAll(async () => {
    redis?.disconnect();
    await service?.stop();
  });

  test("set and get round-trip under bf:sess:<id>", async () => {
    await store.set("abc", { user: { id: "u-1" } }, 60_000);
    await expect(store.get("abc")).resolves.toEqual({ user: { id: "u-1" } });
    expect(await redis.exists("bf:sess:abc")).toBe(1);
  });

  test("the TTL is the idle timeout", async () => {
    await store.set("ttl", { a: 1 }, 30 * 60 * 1000);
    const ttl = await redis.pttl("bf:sess:ttl");
    expect(ttl).toBeGreaterThan(29 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(30 * 60 * 1000);
  });

  test("a short TTL expires", async () => {
    await store.set("short", { a: 1 }, 50);
    await new Promise((r) => setTimeout(r, 120));
    await expect(store.get("short")).resolves.toBeUndefined();
  });

  test("destroy removes it", async () => {
    await store.set("gone", { a: 1 }, 60_000);
    await store.destroy("gone");
    await expect(store.get("gone")).resolves.toBeUndefined();
  });

  test("onlyIfExists renews a live session but never writes back one that has ended", async () => {
    await store.set("live", { a: 1 }, 1_000);
    await expect(store.set("live", { a: 2 }, 60_000, { onlyIfExists: true })).resolves.toBe(true);
    await expect(store.get("live")).resolves.toEqual({ a: 2 });
    expect(await redis.pttl("bf:sess:live")).toBeGreaterThan(50_000);

    await store.destroy("live");
    await expect(store.set("live", { a: 3 }, 60_000, { onlyIfExists: true })).resolves.toBe(false);
    await expect(store.get("live")).resolves.toBeUndefined();
  });

  test("renew moves only the end of a live session, and says when there is none", async () => {
    await store.set("renewed", { a: 1 }, 1_000);
    await expect(store.renew("renewed", 60_000)).resolves.toBe(true);
    expect(await redis.pttl("bf:sess:renewed")).toBeGreaterThan(50_000);
    await expect(store.get("renewed")).resolves.toEqual({ a: 1 });

    await store.destroy("renewed");
    for (const key of ["renewed", "never-was"]) {
      await expect(store.renew(key, 60_000)).resolves.toBe(false);
      expect(await redis.exists(`bf:sess:${key}`)).toBe(0);
    }
  });

  test("a 'session' max age falls back to the default idle timeout", async () => {
    await store.set("browser-session", { a: 1 }, "session");
    expect(await redis.pttl("bf:sess:browser-session")).toBeGreaterThan(29 * 60 * 1000);
  });
});
