import { createHash } from "node:crypto";
import type { Middleware } from "koa";
import type { Experiment } from "../config.js";
import type { User } from "../auth/users.js";

/** Deterministic bucket: the same user always gets the same variant of an experiment. */
export function assignVariant(userId: string, experiment: Experiment): string {
  const digest = createHash("sha256").update(`${experiment.name}:${userId}`).digest();
  return experiment.variants[digest.readUInt32BE(0) % experiment.variants.length] ?? "control";
}

/** Adds `X-Experiments: name=variant;...` and ctx.state.experiments for authenticated requests. */
export function experimentsMiddleware(experiments: Experiment[]): Middleware {
  return async (ctx, next) => {
    const user = ctx.state.user as User | undefined;
    if (user && experiments.length > 0) {
      const assigned = Object.fromEntries(experiments.map((e) => [e.name, assignVariant(user.id, e)]));
      ctx.state.experiments = assigned;
      ctx.set(
        "X-Experiments",
        Object.entries(assigned)
          .map(([name, variant]) => `${name}=${variant}`)
          .join(";"),
      );
    }
    await next();
  };
}
