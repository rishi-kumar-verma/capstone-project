// Rotating refresh tokens with reuse detection (doc: Security Architecture → Refresh Tokens).
// Every rotation retires the presented token. Presenting a retired token again means it leaked,
// so the whole family is revoked, including the newest token, and the user must sign in again.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { RefreshStore } from "./refresh-store.js";

export class InvalidRefreshToken extends Error {
  constructor() {
    super("Invalid or expired refresh token");
    this.name = "InvalidRefreshToken";
  }
}

export class RefreshTokenReuse extends Error {
  /** userId: whose session was revoked, for the audit log. */
  constructor(readonly userId: string) {
    super("Refresh token reused; the session has been revoked");
    this.name = "RefreshTokenReuse";
  }
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export class RefreshTokens {
  constructor(
    private readonly store: RefreshStore,
    /** Lifetime of a token family: the absolute session limit. */
    readonly ttlSeconds = 8 * 3600,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Starts a new family for the user. */
  issue(userId: string): Promise<string> {
    return this.mint(userId, randomUUID(), this.now() + this.ttlSeconds * 1000);
  }

  /** Exchanges a token for a new one in the same family. */
  async rotate(token: string): Promise<{ userId: string; token: string }> {
    const hash = sha256(token);
    const record = await this.store.get(hash);
    if (!record || record.expiresAt <= this.now() || (await this.store.isFamilyRevoked(record.familyId))) {
      throw new InvalidRefreshToken();
    }
    if (!(await this.store.markRotated(hash))) {
      await this.store.revokeFamily(record.familyId);
      throw new RefreshTokenReuse(record.userId);
    }
    return { userId: record.userId, token: await this.mint(record.userId, record.familyId, record.expiresAt) };
  }

  /** Ends the family the token belongs to (sign-out) and returns its user. Unknown tokens are ignored. */
  async revoke(token: string): Promise<string | undefined> {
    const record = await this.store.get(sha256(token));
    if (!record) return undefined;
    await this.store.revokeFamily(record.familyId);
    return record.userId;
  }

  private async mint(userId: string, familyId: string, expiresAt: number): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await this.store.put(sha256(token), { userId, familyId, expiresAt, rotated: false });
    return token;
  }
}
