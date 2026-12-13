import Router from "@koa/router";
import { ApiError } from "../errors.js";
import type { TokenService } from "../auth/tokens.js";
import type { UserDirectory } from "../auth/users.js";

export function loginRoute(users: UserDirectory, tokens: TokenService): Router {
  const router = new Router({ prefix: "/api/v3/auth" });
  router.post("/login", async (ctx) => {
    const body = (ctx.request.body ?? {}) as { username?: unknown; password?: unknown };
    if (typeof body.username !== "string" || typeof body.password !== "string") {
      throw new ApiError(400, "validation_failed", "username and password are required");
    }
    const user = users.authenticate(body.username, body.password);
    if (!user) throw new ApiError(401, "unauthorized", "Invalid username or password");
    ctx.body = { token: await tokens.sign(user), expiresIn: tokens.ttlSeconds, user };
  });
  return router;
}
