import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Middleware } from "koa";
import send from "koa-send";

/** Serves the built React app; unknown non-API GETs get index.html so client-side routes work. */
export function staticWebApp(root: string | undefined): Middleware {
  return async (ctx, next) => {
    await next();
    if (!root || ctx.body !== undefined || ctx.status !== 404) return;
    if (!["GET", "HEAD"].includes(ctx.method) || ctx.path.startsWith("/bff") || ctx.path.startsWith("/api")) return;
    const file = ctx.path.replace(/^\/+/, "");
    if (file && existsSync(join(root, file))) {
      await send(ctx, file, { root, maxage: file.startsWith("assets/") ? 31_536_000_000 : 0, immutable: file.startsWith("assets/") });
      return;
    }
    await send(ctx, "index.html", { root });
  };
}
