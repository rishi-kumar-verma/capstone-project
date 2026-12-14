import Router from "@koa/router";
import { LoginRequest, RefreshRequest, type LoginResponse } from "@brokerflow/api-contracts";
import { permissionsFor, RefreshTokenReuse, type AccessTokens, type RefreshTokens } from "@brokerflow/security";
import type { Audit } from "../audit.js";
import type { User, UserDirectory } from "../auth/users.js";
import { ApiError, parseOr400 } from "../errors.js";

export interface AuthDeps {
  users: UserDirectory;
  accessTokens: AccessTokens;
  refreshTokens: RefreshTokens;
  audit: Audit;
}

/** POST /api/v3/auth/login, /refresh and /logout. */
export function authRoutes({ users, accessTokens, refreshTokens, audit }: AuthDeps): Router {
  const router = new Router({ prefix: "/api/v3/auth" });

  const session = async (user: User, refreshToken: string): Promise<LoginResponse> => ({
    accessToken: await accessTokens.sign(user),
    refreshToken,
    expiresIn: accessTokens.ttlSeconds,
    user: { ...user, permissions: permissionsFor(user.role) },
  });

  router.post("/login", async (ctx) => {
    const { username, password } = parseOr400(LoginRequest, ctx.request.body);
    const user = users.authenticate(username, password);
    if (!user) {
      audit(ctx, { action: "auth.login", outcome: "failure", resourceType: "session", details: { username } });
      throw new ApiError(401, "invalid_credentials", "Invalid username or password");
    }
    ctx.state.user = user;
    ctx.body = await session(user, await refreshTokens.issue(user.id));
    audit(ctx, { action: "auth.login", outcome: "success", resourceType: "session" });
  });

  router.post("/refresh", async (ctx) => {
    const { refreshToken } = parseOr400(RefreshRequest, ctx.request.body);
    let rotated: { userId: string; token: string };
    try {
      rotated = await refreshTokens.rotate(refreshToken);
    } catch (err) {
      if (err instanceof RefreshTokenReuse) {
        // A retired token came back: it may have leaked. The whole session is now revoked.
        audit(ctx, { actor: err.userId, action: "auth.refresh", outcome: "failure", resourceType: "session" });
        throw new ApiError(401, "refresh_token_reused", "Your session has ended. Please sign in again.");
      }
      throw new ApiError(401, "invalid_refresh_token", "Invalid or expired refresh token");
    }
    const user = users.byId(rotated.userId);
    if (!user) throw new ApiError(401, "invalid_refresh_token", "Invalid or expired refresh token");
    ctx.state.user = user;
    ctx.body = await session(user, rotated.token);
    audit(ctx, { action: "auth.refresh", outcome: "success", resourceType: "session" });
  });

  router.post("/logout", async (ctx) => {
    const { refreshToken } = parseOr400(RefreshRequest, ctx.request.body);
    const userId = await refreshTokens.revoke(refreshToken);
    if (userId) audit(ctx, { actor: userId, action: "auth.logout", outcome: "success", resourceType: "session" });
    ctx.status = 204;
  });

  return router;
}
