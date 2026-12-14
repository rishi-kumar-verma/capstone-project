import Router from "@koa/router";
import { permissionsFor } from "@brokerflow/security";
import type { User } from "../auth/users.js";

/** GET /me: the signed-in user, their permissions and experiment assignments. */
export function meRoutes(): Router {
  const router = new Router();
  router.get("/me", (ctx) => {
    const user = ctx.state.user as User;
    ctx.body = { user, permissions: permissionsFor(user.role), experiments: ctx.state.experiments ?? {} };
  });
  return router;
}
