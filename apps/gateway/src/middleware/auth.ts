import type { Middleware } from "koa";
import { ApiError } from "../errors.js";
import type { TokenService } from "../auth/tokens.js";
import type { Role, User } from "../auth/users.js";

export interface AuthState {
  user: User;
  requestId: string;
  experiments?: Record<string, string>;
}

export function authenticate(tokens: TokenService): Middleware {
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

export const ALL_ROLES: readonly Role[] = ["coordinator", "compliance", "finance", "office_manager"];

export function requireRole(...roles: readonly Role[]): Middleware {
  return async (ctx, next) => {
    const user = ctx.state.user as User | undefined;
    if (!user || !roles.includes(user.role)) {
      throw new ApiError(403, "forbidden", "Your role cannot perform this action");
    }
    await next();
  };
}
