import { hashPassword, verifyPassword, type TokenUser } from "@brokerflow/security";

export type User = TokenUser;
export type { Role } from "@brokerflow/security";

const user = (username: string, name: string, role: User["role"]): User => ({
  id: `u-${username}`,
  username,
  name,
  email: `${username}@brokerflow.example`,
  role,
});

/** One demo user per role. They share DEMO_USER_PASSWORD (development and demos only). */
export const DEMO_USERS: readonly User[] = [
  user("coordinator", "Casey Coordinator", "coordinator"),
  user("compliance", "Morgan Compliance", "compliance"),
  user("finance", "Avery Finance", "finance"),
  user("office", "Jordan Office", "office_manager"),
  user("broker", "Taylor Broker", "managing_broker"),
  user("agent", "Riley Agent", "agent"),
  user("admin", "Quinn Admin", "admin"),
];

export class UserDirectory {
  private readonly passwordHash: string;

  constructor(
    private readonly users: readonly User[],
    password: string,
  ) {
    this.passwordHash = hashPassword(password);
  }

  /** The user when the password matches. The hash is checked even for unknown users, so timing does not reveal them. */
  authenticate(username: string, password: string): User | undefined {
    const found = this.users.find((u) => u.username === username);
    const ok = verifyPassword(password, this.passwordHash);
    return found && ok ? found : undefined;
  }

  byId(id: string): User | undefined {
    return this.users.find((u) => u.id === id);
  }
}
