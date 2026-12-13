import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const ROLES = ["coordinator", "compliance", "finance", "office_manager"] as const;
export type Role = (typeof ROLES)[number];

export interface User {
  id: string;
  username: string;
  name: string;
  role: Role;
}

/** One demo user per SRS role. They share DEMO_USER_PASSWORD (dev/demo only). */
export const DEMO_USERS: readonly User[] = [
  { id: "u-coordinator", username: "coordinator", name: "Casey Coordinator", role: "coordinator" },
  { id: "u-compliance", username: "compliance", name: "Morgan Compliance", role: "compliance" },
  { id: "u-finance", username: "finance", name: "Avery Finance", role: "finance" },
  { id: "u-office", username: "office", name: "Jordan Office", role: "office_manager" },
];

export class UserDirectory {
  private readonly salt = randomBytes(16);
  private readonly hash: Buffer;

  constructor(
    private readonly users: readonly User[],
    password: string,
  ) {
    this.hash = scryptSync(password, this.salt, 32);
  }

  /** Returns the user when the password matches; compares hashes in constant time. */
  authenticate(username: string, password: string): User | undefined {
    const user = this.users.find((u) => u.username === username);
    const candidate = scryptSync(password, this.salt, 32);
    const ok = timingSafeEqual(candidate, this.hash);
    return user && ok ? user : undefined;
  }
}
