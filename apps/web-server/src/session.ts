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

export interface SetOptions {
  /** Update a session only while it exists, so one that has ended (sign-out, expiry) is not written back. */
  onlyIfExists?: boolean;
}

/** Where sessions are kept. maxAge is in milliseconds, or "session". */
export interface SessionStore {
  get(key: string): Promise<unknown>;
  /** Resolves to whether the session was written. */
  set(key: string, data: unknown, maxAge?: number | "session", options?: SetOptions): Promise<boolean>;
  /** Starts the session's maxAge again and leaves its data alone. Resolves to whether the session still exists. */
  renew(key: string, maxAge?: number | "session"): Promise<boolean>;
  destroy(key: string): Promise<void>;
}

const FALLBACK_TTL_MS = 30 * 60 * 1000;
const ttl = (maxAge?: number | "session") => (typeof maxAge === "number" && maxAge > 0 ? maxAge : FALLBACK_TTL_MS);

/** In-process sessions, for tests and a single replica. */
export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, { data: unknown; expiresAt: number }>();

  async get(key: string): Promise<unknown> {
    return this.live(key);
  }

  private live(key: string): unknown {
    const entry = this.sessions.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.sessions.delete(key);
      return undefined;
    }
    return entry.data;
  }

  async set(key: string, data: unknown, maxAge?: number | "session", { onlyIfExists = false }: SetOptions = {}): Promise<boolean> {
    if (onlyIfExists && this.live(key) === undefined) return false;
    this.sessions.set(key, { data, expiresAt: Date.now() + ttl(maxAge) });
    return true;
  }

  async renew(key: string, maxAge?: number | "session"): Promise<boolean> {
    return this.set(key, this.live(key), maxAge, { onlyIfExists: true });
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

  async set(key: string, data: unknown, maxAge?: number | "session", { onlyIfExists = false }: SetOptions = {}): Promise<boolean> {
    const args = [`bf:sess:${key}`, JSON.stringify(data), "PX", ttl(maxAge)] as const;
    // XX checks and writes in one step, so no sign-out on another replica can fall in between.
    return (onlyIfExists ? await this.redis.set(...args, "XX") : await this.redis.set(...args)) === "OK";
  }

  async renew(key: string, maxAge?: number | "session"): Promise<boolean> {
    // One step, as with XX above: 1 when the key was there, 0 when the session has ended.
    return (await this.redis.pexpire(`bf:sess:${key}`, ttl(maxAge))) === 1;
  }

  async destroy(key: string): Promise<void> {
    await this.redis.del(`bf:sess:${key}`);
  }
}
