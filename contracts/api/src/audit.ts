import { z } from "zod";
import { PageInfo } from "./transactions.js";

// The audit trail (ADR-009), as the gateway serves it from compliance-node.

export const AuditOutcome = z.enum(["success", "denied", "failure"]);
export type AuditOutcome = z.infer<typeof AuditOutcome>;

/**
 * The actions recorded today. A refused request is recorded under the permission it lacked, e.g. "audit.read";
 * some names ("agent.onboard", "license.verify") are both an action and a permission.
 */
export const AUDIT_ACTIONS = [
  "transaction.create",
  "milestone.complete",
  "agent.onboard",
  "license.verify",
  "license.reject",
  "license.update",
  "listing.register",
  "listing.publish",
  "listing.sell",
  "offer.record",
  "offer.accept",
  "offer.reject",
  "document.upload",
  "checklist.generate",
  "signature.request",
  "signature.record",
  "document.accept",
  "document.reject",
  "checklist.approve",
  "partner.assign",
  "partner.update",
  "commission.calculate",
  "commission.submit",
  "commission.approve",
  "commission.reject",
  "payout.generate",
  "payout.pay",
  "plan.create",
  "auth.login",
  "auth.refresh",
  "auth.logout",
  "transaction.read",
  "agent.read",
  "listing.read",
  "listing.write",
  "checklist.manage",
  "compliance.review",
  "partner.read",
  "partner.manage",
  "commission.read",
  "commission.prepare",
  "commission.plans",
  "audit.read",
  "system.health",
] as const;

export const AuditEntry = z.object({
  eventId: z.string(),
  occurredAt: z.string(),
  source: z.string(),
  actorId: z.string(),
  /** The user's name from the gateway's directory, or actorId when it does not know them. */
  actorName: z.string(),
  role: z.string().optional(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string().optional(),
  outcome: AuditOutcome,
  details: z.record(z.string(), z.string()),
  requestId: z.string().optional(),
  correlationId: z.string().optional(),
  traceId: z.string().optional(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export const AuditPage = z.object({ items: z.array(AuditEntry), page: PageInfo });
export type AuditPage = z.infer<typeof AuditPage>;

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const ActivityQuery = z.object(paging);
export type ActivityQuery = z.infer<typeof ActivityQuery>;

/** A calendar day, YYYY-MM-DD, read in UTC. */
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "Not a real date");

/** from starts at 00:00 UTC; to includes its whole day. */
export const AuditQuery = z
  .object({
    actor: z.string().max(100).optional(),
    action: z.string().max(100).optional(),
    outcome: AuditOutcome.optional(),
    from: Day.optional(),
    to: Day.optional(),
    ...paging,
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ["to"], message: "Must be on or after the from date" });
export type AuditQuery = z.infer<typeof AuditQuery>;
