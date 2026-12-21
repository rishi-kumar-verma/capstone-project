// Partner Coordination (Python): tasks for outside partners, their status and their deadlines.
// Owned records: PartnerTask and its status history.

include "common.thrift"

namespace go partner
namespace py brokerflow_contracts.partner

enum PartnerType {
  ESCROW = 1
  TITLE = 2
  MORTGAGE = 3
  INSPECTION = 4
  APPRAISAL = 5
}

enum TaskStatus {
  ASSIGNED = 1
  IN_PROGRESS = 2
  BLOCKED = 3
  ESCALATED = 4
  DONE = 5
}

/** Computed at read time. */
enum TaskHealth {
  ON_TRACK = 1
  DUE_SOON = 2
  OVERDUE = 3
  COMPLETE = 4
}

struct StatusChange {
  1: required TaskStatus status
  2: optional string note
  3: required string recordedBy
  4: required string recordedAt        // RFC 3339
}

struct PartnerTask {
  1: required string id
  2: required string transactionId
  /** The property's address, copied from the transaction when the task is assigned. */
  3: required string address
  4: required PartnerType partnerType
  5: required string title
  6: required string company
  7: required i32 slaHours
  8: required string dueAt             // RFC 3339: assigned at + slaHours
  9: required TaskStatus status
  10: required TaskHealth health
  11: required string createdAt        // RFC 3339
  /** Newest first; the first entry is the current status. */
  12: required list<StatusChange> history
}

struct AssignTaskRequest {
  1: required string transactionId
  2: required PartnerType partnerType
  3: required string title
  4: required string company
  5: required i32 slaHours
}

struct UpdateTaskRequest {
  1: required string transactionId
  2: required string taskId
  3: required TaskStatus status
  /** Required for BLOCKED and ESCALATED. */
  4: optional string note
}

struct TaskFilter {
  1: optional PartnerType partnerType
  2: optional TaskHealth health
}

struct TaskPage {
  1: required list<PartnerTask> items
  2: required common.PageInfo page
}

service PartnerService extends common.HealthService {
  /** A transaction's tasks, oldest first. Not scoped: the caller reads the transaction under its own scope first. */
  list<PartnerTask> listTasks(1: common.RequestContext rc, 2: string transactionId)

  /** On an active transaction, read from transaction-go under the caller's scope. rc.requestId is the idempotency key. */
  PartnerTask assignTask(1: common.RequestContext rc, 2: AssignTaskRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /** Any open status to In progress, Blocked, Escalated or Done. Done is final. */
  PartnerTask updateTask(1: common.RequestContext rc, 2: UpdateTaskRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict)

  /** Tasks that are not done, across all transactions, soonest due first. */
  TaskPage listOpenTasks(1: common.RequestContext rc, 2: TaskFilter filter, 3: common.PageRequest page)
}
