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

  test("a 'session' max age falls back to the default idle timeout", async () => {
    await store.set("browser-session", { a: 1 }, "session");
    expect(await redis.pttl("bf:sess:browser-session")).toBeGreaterThan(29 * 60 * 1000);
  });
});
