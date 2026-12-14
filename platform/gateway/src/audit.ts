import { randomUUID } from "node:crypto";
import type { Context } from "koa";
import { currentTraceId } from "@brokerflow/observability";
import type { User } from "./auth/users.js";
import { toErrorResponse } from "./errors.js";

export type AuditOutcome = "success" | "denied" | "failure";

/** One audit event as the gateway records it; the AuditQueue sends it to compliance-node (ADR-009). */
export interface AuditRecord {
  eventId: string;
  occurredAt: string;
  source: "gateway";
  actorId: string;
  role?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: AuditOutcome;
  details?: Record<string, string>;
  requestId?: string;
  correlationId?: string;
  traceId?: string;
}

export interface AuditInput {
  /** "<resource>.<verb>", e.g. "auth.login". */
  action: string;
  outcome: AuditOutcome;
  resourceType: string;
  resourceId?: string;
  /** Never passwords, tokens or party contact details. */
  details?: Record<string, string>;
  /** Defaults to the signed-in user; set it for events about someone not signed in. */
  actor?: string;
}

/**
 * Records an event only the gateway sees: sign-ins, refreshes, sign-outs, refused requests and failed
 * changes. Successful changes are recorded by the service that makes them, in the same transaction.
 */
export type Audit = (ctx: Context, input: AuditInput) => void;

export function createAudit(record: (event: AuditRecord) => void, now: () => number = Date.now): Audit {
  return (ctx, { action, outcome, resourceType, resourceId, details, actor }) => {
    const user = ctx.state.user as User | undefined;
    record({
      eventId: randomUUID(),
      occurredAt: new Date(now()).toISOString(),
      source: "gateway",
      actorId: actor ?? user?.id ?? "anonymous",
      role: user?.role,
      action,
      resourceType,
      resourceId,
      outcome,
      details,
      requestId: ctx.state.requestId as string | undefined,
      correlationId: ctx.state.correlationId as string | undefined,
      traceId: currentTraceId(),
    });
  };
}

/** Runs a change. If it fails, records the failure with the HTTP status it answered, then rethrows. */
export async function audited(
  ctx: Context,
  audit: Audit,
  target: Omit<AuditInput, "outcome" | "actor">,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (err) {
    const { status } = toErrorResponse(err);
    audit(ctx, { ...target, outcome: "failure", details: { ...target.details, status: String(status) } });
    throw err;
  }
}
