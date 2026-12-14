import type { AuditEntry, AuditPage, AuditQuery } from "@brokerflow/api-contracts";
import { compliance } from "@brokerflow/contracts";
import type { AuditOutcome, AuditRecord } from "../audit.js";
import type { UserDirectory } from "../auth/users.js";

export const OUTCOME_TO_THRIFT: Record<AuditOutcome, number> = {
  success: compliance.AuditOutcome.SUCCESS,
  denied: compliance.AuditOutcome.DENIED,
  failure: compliance.AuditOutcome.FAILURE,
};

export function toThriftAuditEvent(record: AuditRecord): InstanceType<typeof compliance.AuditEvent> {
  return new compliance.AuditEvent({ ...record, outcome: OUTCOME_TO_THRIFT[record.outcome] });
}

const OUTCOME_FROM_THRIFT: Partial<Record<number, AuditOutcome>> = {
  [compliance.AuditOutcome.SUCCESS]: "success",
  [compliance.AuditOutcome.DENIED]: "denied",
  [compliance.AuditOutcome.FAILURE]: "failure",
};
const DAY_MS = 86_400_000;
const optional = (value: string | null | undefined) => value ?? undefined;

/** from/to are UTC days: from starts at its midnight; to includes its whole day, so it ends at the next midnight. */
export function toThriftAuditFilter(query: AuditQuery): InstanceType<typeof compliance.AuditFilter> {
  return new compliance.AuditFilter({
    actorId: query.actor || undefined,
    action: query.action || undefined,
    outcome: query.outcome ? OUTCOME_TO_THRIFT[query.outcome] : undefined,
    from: query.from ? new Date(`${query.from}T00:00:00Z`).toISOString() : undefined,
    to: query.to ? new Date(Date.parse(`${query.to}T00:00:00Z`) + DAY_MS).toISOString() : undefined,
  });
}

export function toAuditEntryDto(event: InstanceType<typeof compliance.AuditEvent>, users: UserDirectory): AuditEntry {
  return {
    eventId: event.eventId,
    occurredAt: event.occurredAt,
    source: event.source,
    actorId: event.actorId,
    actorName: users.byId(event.actorId)?.name ?? event.actorId,
    role: optional(event.role),
    action: event.action,
    resourceType: event.resourceType,
    resourceId: optional(event.resourceId),
    outcome: OUTCOME_FROM_THRIFT[event.outcome] ?? "failure",
    details: event.details ?? {},
    requestId: optional(event.requestId),
    correlationId: optional(event.correlationId),
    traceId: optional(event.traceId),
  };
}

export function toAuditPageDto(page: InstanceType<typeof compliance.AuditPage>, users: UserDirectory): AuditPage {
  return {
    items: page.items.map((event) => toAuditEntryDto(event, users)),
    page: { page: page.page.page, pageSize: page.page.pageSize, total: page.page.total },
  };
}
