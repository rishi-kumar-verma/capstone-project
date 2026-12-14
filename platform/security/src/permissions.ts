// The permission matrix (doc: Security Architecture → Authorization). The data lives in permissions.json
// so the gateway, the web server and the integration tests all read the same table.
import matrix from "./permissions.json" with { type: "json" };

export const ROLES = [
  "coordinator",
  "compliance",
  "finance",
  "office_manager",
  "managing_broker",
  "agent",
  "admin",
] as const;
export type Role = (typeof ROLES)[number];

/** "all": any record; "own": only records where the caller is a party (resource authorization). */
export type Scope = "all" | "own";
export type Permission = keyof typeof matrix;

export const PERMISSIONS = Object.keys(matrix) as Permission[];

const table = matrix as Record<Permission, Partial<Record<Role, Scope>>>;

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** The scope a role holds for a permission, or undefined when the role lacks it. */
export function scopeFor(role: Role, permission: Permission): Scope | undefined {
  // Own properties only: a role named like an inherited property ("__proto__", "toString") gets nothing.
  const grants = table[permission];
  return Object.hasOwn(grants, role) ? grants[role] : undefined;
}

/** Every permission the role holds, with its scope. */
export function permissionsFor(role: Role): Partial<Record<Permission, Scope>> {
  const granted: Partial<Record<Permission, Scope>> = {};
  for (const permission of PERMISSIONS) {
    const scope = scopeFor(role, permission);
    if (scope) granted[permission] = scope;
  }
  return granted;
}
