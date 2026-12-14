import type { Middleware } from "koa";
import { scopeFor, type AccessTokens, type Permission, type Scope } from "@brokerflow/security";
import type { Audit } from "../audit.js";
import type { User } from "../auth/users.js";
import { ApiError } from "../errors.js";

export interface AuthState {
  user: User;
  requestId: string;
  correlationId: string;
  /** Set by requirePermission: "all" or "own". */
  scope?: Scope;
  experiments?: Record<string, string>;
}

/** Requires a valid access token and puts its user on ctx.state.user. */
export function authenticate(tokens: AccessTokens): Middleware {
  return async (ctx, next) => {
    const header = ctx.get("Authorization");
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (!token) throw new ApiError(401, "unauthorized", "Authentication required");
    try {
      ctx.state.user = await tokens.verify(token);
    } catch {
      throw new ApiError(401, "unauthorized", "Invalid or expired token");
    }
    await next();
  };
}

/** Requires the permission (permission matrix) and puts the role's scope for it on ctx.state.scope. */
export function requirePermission(permission: Permission, audit: Audit): Middleware {
  return async (ctx, next) => {
    const user = ctx.state.user as User | undefined;
    const scope = user ? scopeFor(user.role, permission) : undefined;
    if (!scope) {
      audit(ctx, { action: permission, outcome: "denied" });
      throw new ApiError(403, "forbidden", "Your role cannot perform this action");
    }
    ctx.state.scope = scope;
    await next();
  };
}
