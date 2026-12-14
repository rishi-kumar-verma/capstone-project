// Compliance & Documents (Node.js): checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock.
// Owned records: Document, Checklist, Review, AuditEvent.
// The audit trail comes first (phase 2, slice 1; ADR-009). Document and review operations follow in slice 3.

include "common.thrift"

namespace go compliance
namespace py brokerflow_contracts.compliance

enum AuditOutcome {
  SUCCESS = 1
  DENIED = 2
  FAILURE = 3
}

/** One thing a user or service did. Services record it in their outbox; the gateway sends its own directly. */
struct AuditEvent {
  1: required string eventId          // UUID; repeated deliveries of the same id are stored once
  2: required string occurredAt       // RFC 3339
  3: required string source           // the recording service, e.g. "transaction-go" or "gateway"
  4: required string actorId
  5: optional string role
  6: required string action           // <resource>.<verb>, e.g. "milestone.complete"
  7: required string resourceType
  8: optional string resourceId
  9: required AuditOutcome outcome
  10: optional map<string, string> details
  11: optional string requestId
  12: optional string correlationId
  13: optional string traceId
}

struct AuditFilter {
  1: optional string resourceType
  2: optional string resourceId
  3: optional string actorId
  4: optional string action
  5: optional AuditOutcome outcome
  6: optional string from             // RFC 3339, inclusive
  7: optional string to               // RFC 3339, exclusive
}

struct AuditPage {
  1: required list<AuditEvent> items
  2: required common.PageInfo page
}

service ComplianceService extends common.HealthService {
  /** Stores up to 100 events, all or nothing; an eventId already stored is skipped. */
  void recordAuditEvents(1: common.RequestContext rc, 2: list<AuditEvent> events)
    throws (1: common.ValidationError invalid)

  /** Newest first (occurredAt, then insertion order). */
  AuditPage listAuditEvents(1: common.RequestContext rc, 2: AuditFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
