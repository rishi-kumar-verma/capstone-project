// Shared types for every BrokerFlow Nexus service.
// Source of truth: generated code in contracts/{go,python,node} is produced from these files by `npm run codegen`.

namespace go common
namespace py brokerflow_contracts.common

/** Calendar date, ISO-8601 `YYYY-MM-DD`. */
typedef string ISODate

/**
 * Caller identity, set by the gateway on every business call.
 * Fields 4-6 are optional, so callers that predate them stay wire-compatible.
 */
struct RequestContext {
  1: required string requestId
  2: required string userId
  3: required string role
  /** End-to-end correlation id (X-Correlation-Id), for logs and traces. */
  4: optional string correlationId
  5: optional string email
  /** "all" (default) or "own": only records where the caller is a party, matched by email. */
  6: optional string scope
}

struct PageRequest {
  1: i32 page = 1
  2: i32 pageSize = 20
}

struct PageInfo {
  1: i32 page
  2: i32 pageSize
  3: i32 total
}

/** Money in minor units (cents) with an ISO-4217 currency code. */
struct Money {
  1: i64 amountMinor
  2: string currency
}

struct FieldError {
  1: string field
  2: string message
}

exception NotFound {
  1: string message
}

exception ValidationError {
  1: string message
  2: list<FieldError> fields
}

exception Conflict {
  1: string message
}

/**
 * A service this call depends on did not answer in time, or failed (ADR-010).
 * Thrift reserves the word "service", so the field naming it is "dependency".
 */
exception Unavailable {
  1: string message
  /** The service that did not answer, e.g. "backoffice-go". */
  2: string dependency
}

enum HealthState {
  OK = 1
  DEGRADED = 2
  DOWN = 3
}

struct HealthStatus {
  1: string service
  2: string version
  3: HealthState state
  4: map<string, string> checks
}

/** Every domain service extends this. */
service HealthService {
  HealthStatus health()
}
