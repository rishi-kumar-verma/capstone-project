// Compliance & Documents (Node.js): checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock.
// Owned records: Document, Checklist, Review, AuditEvent.
// The audit trail is ADR-009. Documents, signatures and reviews are ADR-011: a transaction's "file" is all of them together.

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

/** The six items of every transaction's checklist. */
enum ChecklistItemType {
  PURCHASE_AGREEMENT = 1
  SELLER_DISCLOSURE = 2
  INSPECTION_REPORT = 3
  APPRAISAL_REPORT = 4
  LOAN_APPROVAL = 5
  CLOSING_DISCLOSURE = 6
}

/** Worked out from the item's latest version. */
enum ItemStatus {
  MISSING = 1
  AWAITING_SIGNATURES = 2
  READY_FOR_REVIEW = 3
  ACCEPTED = 4
  REJECTED = 5
}

enum FileState {
  NEEDS_REVIEW = 1
  WAITING = 2
  READY_TO_APPROVE = 3
  APPROVED = 4
}

enum SignerRole {
  BUYER = 1
  SELLER = 2
}

enum ReviewDecision {
  ACCEPTED = 1
  REJECTED = 2
}

struct Signer {
  1: required string id
  2: required SignerRole role
  3: required string name
  4: optional string signedAt         // RFC 3339
  5: optional string recordedBy
}

struct Review {
  1: required ReviewDecision decision
  2: optional string reason
  3: required string reviewerId
  4: required string decidedAt        // RFC 3339
}

/** One uploaded version. */
struct Document {
  1: required string id
  2: required i32 version
  3: required string fileName
  4: required string contentType
  5: required i32 sizeBytes
  6: required string sha256
  7: required string uploadedBy
  8: required string uploadedAt       // RFC 3339
  9: optional string sentForSignatureAt
  /** Empty until it is sent for signature. */
  10: required list<Signer> signers
  /** The latest decision. */
  11: optional Review review
}

struct ChecklistItem {
  1: required ChecklistItemType type
  /** Who must sign; empty when nobody does. */
  2: required list<SignerRole> signedBy
  3: required ItemStatus status
  /** Newest first. */
  4: required list<Document> versions
}

/** A transaction's checklist, documents, signatures and reviews. */
struct ComplianceFile {
  1: required string transactionId
  /** Always the six items, in checklist order. */
  2: required list<ChecklistItem> items
  /** The fields below are absent until the checklist is generated. */
  3: optional FileState state
  4: optional string generatedBy
  5: optional string generatedAt
  6: optional string approvedBy
  7: optional string approvedAt
}

struct UploadDocumentRequest {
  1: required string transactionId
  2: required ChecklistItemType item
  3: required string fileName
  4: required binary content
}

struct DocumentContent {
  1: required string fileName
  2: required string contentType
  3: required binary content
}

struct ReviewDocumentRequest {
  1: required string transactionId
  2: required string documentId
  3: required ReviewDecision decision
  /** Required when rejecting. */
  4: optional string reason
}

/** A row of the reviewer's list. */
struct FileSummary {
  1: required string transactionId
  2: required string address
  3: required common.ISODate closingDate
  4: required FileState state
  5: required i32 readyItems
  6: required i32 acceptedItems
  7: required i32 totalItems
}

struct FileFilter {
  1: optional FileState state
}

struct FilePage {
  1: required list<FileSummary> items
  2: required common.PageInfo page
}

service ComplianceService extends common.HealthService {
  /** Stores up to 100 events, all or nothing; an eventId already stored is skipped. */
  void recordAuditEvents(1: common.RequestContext rc, 2: list<AuditEvent> events)
    throws (1: common.ValidationError invalid)

  /** Newest first (occurredAt, then insertion order). */
  AuditPage listAuditEvents(1: common.RequestContext rc, 2: AuditFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  // Every change below reads the transaction from transaction-go first, under the caller's scope (ADR-011).
  // A document, signer or transaction id that is unknown, malformed or belongs elsewhere answers NotFound.

  /** Not scoped: the gateway reads the transaction under the caller's scope first. */
  ComplianceFile getComplianceFile(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound)

  /** The bytes of one version. Not scoped, as above. */
  DocumentContent getDocumentContent(1: common.RequestContext rc, 2: string transactionId, 3: string documentId)
    throws (1: common.NotFound notFound, 2: common.Unavailable unavailable)

  /** Adds the item's next version. The same bytes as the latest version add nothing. */
  ComplianceFile uploadDocument(1: common.RequestContext rc, 2: UploadDocumentRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /** Once per transaction; generating again answers with the existing file. */
  ComplianceFile generateChecklist(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** Asks every matching party for a signature on the item's latest version. */
  ComplianceFile sendForSignature(1: common.RequestContext rc, 2: string transactionId, 3: string documentId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  ComplianceFile recordSignature(1: common.RequestContext rc, 2: string transactionId, 3: string signerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  ComplianceFile reviewDocument(1: common.RequestContext rc, 2: ReviewDocumentRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /** Final: an approved file's documents can't change. */
  ComplianceFile approveFile(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** Generated checklists, soonest closing date first. */
  FilePage listFiles(1: common.RequestContext rc, 2: FileFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
