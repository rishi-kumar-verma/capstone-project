// Where refresh tokens live. Records are keyed by SHA-256 of the token; the raw token is never stored.

export interface RefreshRecord {
  userId: string;
  familyId: string;
  /** Epoch milliseconds. A family keeps the expiry of its first token, so refreshing never extends it. */
  expiresAt: number;
  rotated: boolean;
}

export interface RefreshStore {
  get(hash: string): Promise<RefreshRecord | undefined>;
  put(hash: string, record: RefreshRecord): Promise<void>;
  /** Marks the record rotated. Returns false if it was already rotated or no longer exists. Must be atomic. */
  markRotated(hash: string): Promise<boolean>;
  revokeFamily(familyId: string): Promise<void>;
  isFamilyRevoked(familyId: string): Promise<boolean>;
}

/** In-process store for tests and single-instance development. */
export class MemoryRefreshStore implements RefreshStore {
  private readonly byHash = new Map<string, RefreshRecord>();
  private readonly revoked = new Set<string>();

  async get(hash: string): Promise<RefreshRecord | undefined> {
    const record = this.byHash.get(hash);
    return record && { ...record };
  }

  async put(hash: string, record: RefreshRecord): Promise<void> {
    this.byHash.set(hash, { ...record });
  }

  async markRotated(hash: string): Promise<boolean> {
    const record = this.byHash.get(hash);
    if (!record || record.rotated) return false;
    record.rotated = true;
    return true;
  }

  async revokeFamily(familyId: string): Promise<void> {
    this.revoked.add(familyId);
  }

  async isFamilyRevoked(familyId: string): Promise<boolean> {
    return this.revoked.has(familyId);
  }

  /** Test helpers: the stored keys and records. */
  keys(): string[] {
    return [...this.byHash.keys()];
  }

  records(): IterableIterator<RefreshRecord> {
    return this.byHash.values();
  }
}
