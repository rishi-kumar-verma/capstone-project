// Shared types for every BrokerFlow Nexus service.
// Source of truth: generated code in contracts/{go,python,node} is produced from these files by `npm run codegen`.

namespace go common
namespace py brokerflow_contracts.common

/** Calendar date, ISO-8601 `YYYY-MM-DD`. */
typedef string ISODate

/** Caller identity, set by the gateway on every business call. */
struct RequestContext {
  1: required string requestId
  2: required string userId
  3: required string role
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
