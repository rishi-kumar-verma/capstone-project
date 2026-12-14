import type { Redis } from "ioredis";
import type { Permissions, User } from "@brokerflow/api-contracts";

/** What the web server keeps per signed-in browser. Tokens never reach the browser. */
export interface SessionData {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms when the access token expires. */
  accessExpiresAt: number;
  user: User;
  permissions: Permissions;
  /** Epoch ms of sign-in, for the absolute session limit. */
  createdAt: number;
}

/** koa-session's external store contract. maxAge is in milliseconds, or "session". */
export interface SessionStore {
  get(key: string): Promise<unknown>;
  set(key: string, data: unknown, maxAge?: number | "session"): Promise<void>;
  destroy(key: string): Promise<void>;
}

const FALLBACK_TTL_MS = 30 * 60 * 1000;
const ttl = (maxAge?: number | "session") => (typeof maxAge === "number" && maxAge > 0 ? maxAge : FALLBACK_TTL_MS);

/** In-process sessions, for tests and a single replica. */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, { data: unknown; expiresAt: number }>();

  async get(key: string): Promise<unknown> {
    const entry = this.sessions.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.sessions.delete(key);
      return undefined;
    }
    return entry.data;
  }

  async set(key: string, data: unknown, maxAge?: number | "session"): Promise<void> {
    this.sessions.set(key, { data, expiresAt: Date.now() + ttl(maxAge) });
  }

  async destroy(key: string): Promise<void> {
    this.sessions.delete(key);
  }
}

/** Sessions in Redis under bf:sess:<id>, expiring with the idle timeout, shared by every replica. */
export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: Redis) {}

  async get(key: string): Promise<unknown> {
    const value = await this.redis.get(`bf:sess:${key}`);
    return value ? (JSON.parse(value) as unknown) : undefined;
  }

  async set(key: string, data: unknown, maxAge?: number | "session"): Promise<void> {
    await this.redis.set(`bf:sess:${key}`, JSON.stringify(data), "PX", ttl(maxAge));
  }

  async destroy(key: string): Promise<void> {
    await this.redis.del(`bf:sess:${key}`);
  }
}
