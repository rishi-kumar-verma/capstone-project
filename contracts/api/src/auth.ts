import { z } from "zod";

// Mirrors platform/security (permissions.json); a test keeps the two in step.
// Kept here so browser code can use it without the server-side security package.
export const ROLES = ["coordinator", "compliance", "finance", "office_manager", "managing_broker", "agent", "admin"] as const;
export const Role = z.enum(ROLES);
export type Role = z.infer<typeof Role>;

/** The demo users, one per role; ids are "u-<username>". The gateway signs them in; the Audit log filters by them. */
export const DEMO_DIRECTORY: readonly { username: string; name: string; role: Role }[] = [
  { username: "coordinator", name: "Casey Coordinator", role: "coordinator" },
  { username: "compliance", name: "Morgan Compliance", role: "compliance" },
  { username: "finance", name: "Avery Finance", role: "finance" },
  { username: "office", name: "Jordan Office", role: "office_manager" },
  { username: "broker", name: "Taylor Broker", role: "managing_broker" },
  { username: "agent", name: "Riley Agent", role: "agent" },
  { username: "admin", name: "Quinn Admin", role: "admin" },
];

export const PERMISSIONS = [
  "transaction:read",
  "transaction:create",
  "milestone:complete",
  "system:health",
  "audit:read",
  "agent:read",
  "agent:onboard",
  "license:verify",
  "listing:read",
  "listing:write",
  "document:upload",
  "checklist:manage",
  "compliance:review",
  "partner:read",
  "partner:manage",
  "commission:read",
  "commission:prepare",
  "commission:approve",
  "commission:plans",
] as const;
export const Permission = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof Permission>;

/** "all": any record; "own": only records where the user is a party. */
export const Scope = z.enum(["all", "own"]);
export type Scope = z.infer<typeof Scope>;

/** The permissions a user holds, with their scope. A missing key means "not allowed". */
export const Permissions = z.partialRecord(Permission, Scope);
export type Permissions = z.infer<typeof Permissions>;

export const User = z.object({
  id: z.string(),
  username: z.string(),
  name: z.string(),
  email: z.string(),
  role: Role,
});
export type User = z.infer<typeof User>;

export const LoginRequest = z.object({
  username: z.string().trim().min(1, { error: "Enter your username." }).max(100),
  password: z.string().min(1, { error: "Enter your password." }).max(200),
});
export type LoginRequest = z.infer<typeof LoginRequest>;

export const RefreshRequest = z.object({ refreshToken: z.string().min(1).max(200) });
export type RefreshRequest = z.infer<typeof RefreshRequest>;

/** POST /auth/login and POST /auth/refresh. */
export const LoginResponse = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  /** Access-token lifetime in seconds. */
  expiresIn: z.number().int().positive(),
  user: User.extend({ permissions: Permissions }),
});
export type LoginResponse = z.infer<typeof LoginResponse>;

/** GET /bff/session: what the React app needs to render for the signed-in user. */
export const SessionView = z.object({
  user: User,
  permissions: Permissions,
  flags: z.record(z.string(), z.boolean()),
  experiments: z.record(z.string(), z.string()),
});
export type SessionView = z.infer<typeof SessionView>;
