import type { Context } from "koa";
import type { Logger } from "@brokerflow/observability";
import type { User } from "./auth/users.js";

export interface AuditEvent {
  action: string;
  outcome: "success" | "denied" | "failure";
  resource?: string;
  /** Defaults to the signed-in user; set it for auth events that happen before sign-in. */
  actor?: string;
}

/** Writes one audit line: { event: "audit", actor, role, action, resource, outcome, correlation_id, request_id }. */
export type Audit = (ctx: Context, event: AuditEvent) => void;

export function createAudit(logger?: Logger): Audit {
  return (ctx, { action, outcome, resource, actor }) => {
    if (!logger) return;
    const user = ctx.state.user as User | undefined;
    const line = {
      event: "audit",
      actor: actor ?? user?.id ?? "anonymous",
      role: user?.role,
      action,
      resource,
      outcome,
      correlation_id: ctx.state.correlationId as string | undefined,
      request_id: ctx.state.requestId as string | undefined,
    };
    if (outcome === "success") logger.info(line, "audit");
    else logger.warn(line, "audit");
  };
}

/** Runs a mutation and audits its outcome. run may return the resource it created. */
export async function audited(
  ctx: Context,
  audit: Audit,
  action: string,
  resource: string | undefined,
  run: () => Promise<string | void>,
): Promise<void> {
  try {
    const created = await run();
    audit(ctx, { action, resource: created ?? resource, outcome: "success" });
  } catch (err) {
    audit(ctx, { action, resource, outcome: "failure" });
    throw err;
  }
}
