// Refresh tokens in Redis, shared by every gateway replica.
//   bf:rt:<sha256>              JSON record, expires with its family
//   bf:rtf:<familyId>:revoked   "1" once the family is revoked (sign-out or reuse)
import type { Redis } from "ioredis";
import type { RefreshRecord, RefreshStore } from "./refresh-store.js";

const recordKey = (hash: string) => `bf:rt:${hash}`;
const revokedKey = (familyId: string) => `bf:rtf:${familyId}:revoked`;

// Atomically flips rotated=false → true, keeping the key's remaining TTL. Returns 1 only for the first caller.
const MARK_ROTATED = `
local value = redis.call("GET", KEYS[1])
if not value then return 0 end
local record = cjson.decode(value)
if record.rotated then return 0 end
record.rotated = true
redis.call("SET", KEYS[1], cjson.encode(record), "KEEPTTL")
return 1
`;

export class RedisRefreshStore implements RefreshStore {
  constructor(private readonly redis: Redis) {}

  async get(hash: string): Promise<RefreshRecord | undefined> {
    const value = await this.redis.get(recordKey(hash));
    return value ? (JSON.parse(value) as RefreshRecord) : undefined;
  }

  async put(hash: string, record: RefreshRecord): Promise<void> {
    const ttl = record.expiresAt - Date.now();
    if (ttl <= 0) return;
    await this.redis.set(recordKey(hash), JSON.stringify(record), "PX", ttl);
  }

  async markRotated(hash: string): Promise<boolean> {
    return (await this.redis.eval(MARK_ROTATED, 1, recordKey(hash))) === 1;
  }

  async revokeFamily(familyId: string): Promise<void> {
    // Refresh families live at most 8 hours (the absolute session limit); keep the marker a little longer.
    await this.redis.set(revokedKey(familyId), "1", "EX", 9 * 3600);
  }

  async isFamilyRevoked(familyId: string): Promise<boolean> {
    return (await this.redis.exists(revokedKey(familyId))) === 1;
  }
}
