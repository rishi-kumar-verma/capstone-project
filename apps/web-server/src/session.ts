/**
 * In-memory session store for koa-session: the cookie carries only a session id.
 * Good for a single BFF replica; swap for Redis when running several.
 */
export class MemorySessionStore {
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

  async set(key: string, data: unknown, maxAge: number): Promise<void> {
    this.sessions.set(key, { data, expiresAt: Date.now() + maxAge });
  }

  async destroy(key: string): Promise<void> {
    this.sessions.delete(key);
  }
}

export interface SessionData {
  token?: string;
  user?: { id: string; name: string; role: string; username?: string };
}
