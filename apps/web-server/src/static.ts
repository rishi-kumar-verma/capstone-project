import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { Middleware } from "koa";
import send from "koa-send";
import { isBffPath } from "./paths.js";

/** Serves the built React app; unknown non-API GETs get index.html so client-side routes work. */
export function staticWebApp(root: string | undefined): Middleware {
  const base = root ? resolve(root) : undefined;
  return async (ctx, next) => {
    await next();
    if (!base || ctx.body !== undefined || ctx.status !== 404) return;
    if (!["GET", "HEAD"].includes(ctx.method) || isBffPath(ctx.path) || ctx.path.startsWith("/api")) return;
    const file = ctx.path.replace(/^\/+/, "");
    // Only paths inside the root are looked up, so a "../" request cannot probe the disk.
    const full = resolve(base, file);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- full is checked to lie inside the web root
    if (file && full.startsWith(base + sep) && existsSync(full)) {
      await send(ctx, file, { root, maxage: file.startsWith("assets/") ? 31_536_000_000 : 0, immutable: file.startsWith("assets/") });
      return;
    }
    await send(ctx, "index.html", { root });
  };
}
