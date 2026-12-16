// The audit trail's rules (ADR-009): what an event must look like, how a query filters, and how rows map back.
import { common, compliance } from "@brokerflow/contracts";

export type AuditEvent = InstanceType<typeof compliance.AuditEvent>;
export type AuditFilter = InstanceType<typeof compliance.AuditFilter>;
type FieldError = InstanceType<typeof common.FieldError>;

export const MAX_BATCH = 100;
export const MAX_PAGE_SIZE = 100;
const MAX_TEXT = 200;
const MAX_DETAILS = 20;
const MAX_DETAIL_VALUE = 2000; // milestone evidence may be up to 2000 characters

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;
// RFC 3339: a date and time up front, an explicit zone at the end; Date.parse checks the rest.
const TIMESTAMP_START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const TIMESTAMP_ZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

export type OutcomeName = "success" | "denied" | "failure";

export const OUTCOME_NAMES: Partial<Record<number, OutcomeName>> = {
  [compliance.AuditOutcome.SUCCESS]: "success",
  [compliance.AuditOutcome.DENIED]: "denied",
  [compliance.AuditOutcome.FAILURE]: "failure",
};

const OUTCOME_VALUES: Record<OutcomeName, number> = {
  success: compliance.AuditOutcome.SUCCESS,
  denied: compliance.AuditOutcome.DENIED,
  failure: compliance.AuditOutcome.FAILURE,
};

/** A row of audit_events as pg returns it. */
export interface AuditRow {
  event_id: string;
  occurred_at: Date;
  source: string;
  actor_id: string;
  role: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: OutcomeName;
  details: Record<string, string>;
  request_id: string | null;
  correlation_id: string | null;
  trace_id: string | null;
}

const fieldError = (field: string, message: string) => new common.FieldError({ field, message });
const isTimestamp = (value: string) =>
  value.length <= 40 && TIMESTAMP_START.test(value) && TIMESTAMP_ZONE.test(value) && !Number.isNaN(Date.parse(value));
const hasNul = (value: unknown) => String(value ?? "").includes("\0");
const isText = (value: string | null | undefined): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT && !hasNul(value);
const TEXT_RULE = `Must be 1–${MAX_TEXT} characters, without NUL`;

/**
 * Field errors for a batch, named like "events[3].action"; empty when the batch may be stored.
 *
 * Senders retry whatever isn't refused here, so anything Postgres can't store must be: one such event
 * would hold up every event behind it. That means NUL characters, and a resource_id too long for its
 * index. The length of a request id is not limited, because its caller picks it: refusing a long one
 * would let them keep their own changes out of the trail.
 */
export function validateEvents(events: AuditEvent[]): FieldError[] {
  if (events.length > MAX_BATCH) return [fieldError("events", `At most ${MAX_BATCH} events per call`)];
  const errors: FieldError[] = [];
  events.forEach((event, i) => {
    const at = (name: string) => `events[${i}].${name}`;
    if (!UUID.test(event.eventId ?? "")) errors.push(fieldError(at("eventId"), "Must be a UUID"));
    if (!isTimestamp(event.occurredAt ?? "")) errors.push(fieldError(at("occurredAt"), "Must be an RFC 3339 timestamp"));
    for (const name of ["source", "actorId"] as const) {
      if (!isText(event[name])) errors.push(fieldError(at(name), TEXT_RULE));
    }
    if (!isText(event.action) || !ACTION.test(event.action)) errors.push(fieldError(at("action"), "Must look like resource.verb"));
    if (!isText(event.resourceType)) errors.push(fieldError(at("resourceType"), TEXT_RULE));
    if (event.resourceId && !isText(event.resourceId)) errors.push(fieldError(at("resourceId"), TEXT_RULE));
    for (const name of ["role", "requestId", "correlationId", "traceId"] as const) {
      if (hasNul(event[name])) errors.push(fieldError(at(name), "Must not contain NUL"));
    }
    if (!OUTCOME_NAMES[event.outcome]) errors.push(fieldError(at("outcome"), "Unknown outcome"));
    const details = Object.entries(event.details ?? {});
    if (details.some(([key, value]) => hasNul(key) || hasNul(value))) errors.push(fieldError(at("details"), "Must not contain NUL"));
    if (details.length > MAX_DETAILS || details.some(([key, value]) => key.length > MAX_TEXT || String(value).length > MAX_DETAIL_VALUE)) {
      errors.push(fieldError(at("details"), `At most ${MAX_DETAILS} entries of up to ${MAX_DETAIL_VALUE} characters`));
    }
  });
  return errors;
}

/** Field errors for any list's page. */
export function validatePage(page: number, pageSize: number): FieldError[] {
  const errors: FieldError[] = [];
  if (!Number.isInteger(page) || page < 1) errors.push(fieldError("page.page", "Must be 1 or more"));
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    errors.push(fieldError("page.pageSize", `Must be 1–${MAX_PAGE_SIZE}`));
  }
  return errors;
}

/** Field errors for a listAuditEvents call. */
export function validateQuery(filter: AuditFilter, page: number, pageSize: number): FieldError[] {
  const errors: FieldError[] = [];
  if (filter.from && !isTimestamp(filter.from)) errors.push(fieldError("filter.from", "Must be an RFC 3339 timestamp"));
  if (filter.to && !isTimestamp(filter.to)) errors.push(fieldError("filter.to", "Must be an RFC 3339 timestamp"));
  if (filter.outcome != null && !OUTCOME_NAMES[filter.outcome]) errors.push(fieldError("filter.outcome", "Unknown outcome"));
  return [...errors, ...validatePage(page, pageSize)];
}

export function toValidationError(fields: FieldError[]) {
  return new common.ValidationError({ message: "Audit request is invalid", fields });
}

/** The WHERE clause for a filter, with $1… parameters in order. */
export function whereClause(filter: AuditFilter): { sql: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const add = (condition: string, value: unknown) => {
    params.push(value);
    conditions.push(`${condition} $${params.length}`);
  };
  if (filter.resourceType) add("resource_type =", filter.resourceType);
  if (filter.resourceId) add("resource_id =", filter.resourceId);
  if (filter.actorId) add("actor_id =", filter.actorId);
  if (filter.action) add("action =", filter.action);
  if (filter.outcome != null) add("outcome =", OUTCOME_NAMES[filter.outcome]);
  if (filter.from) add("occurred_at >=", filter.from);
  if (filter.to) add("occurred_at <", filter.to);
  return { sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export function toAuditEvent(row: AuditRow): AuditEvent {
  return new compliance.AuditEvent({
    eventId: row.event_id,
    occurredAt: row.occurred_at.toISOString(),
    source: row.source,
    actorId: row.actor_id,
    role: row.role ?? undefined,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id ?? undefined,
    outcome: OUTCOME_VALUES[row.outcome],
    details: row.details,
    requestId: row.request_id ?? undefined,
    correlationId: row.correlation_id ?? undefined,
    traceId: row.trace_id ?? undefined,
  });
}
