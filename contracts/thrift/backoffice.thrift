// Agent & Office Operations (Go): agent onboarding, license tracking, office setup, operational reports.
// Owned records: Agent, License, Office (Team comes later).
// Phase 2, slice 2: onboarding agents and deciding their licenses (demo steps 1-2).

include "common.thrift"

namespace go backoffice
namespace py brokerflow_contracts.backoffice

enum AgentStatus {
  ONBOARDING = 1
  ACTIVE = 2
}

enum LicenseStatus {
  PENDING = 1
  VERIFIED = 2
  REJECTED = 3
}

struct Office {
  1: required string id
  2: required string name
  3: required string region
}

struct LicenseInput {
  1: required string state              // two letters, e.g. "TX"
  2: required string number
  3: required common.ISODate expiresOn
}

struct License {
  1: required string state
  2: required string number
  3: required common.ISODate expiresOn
  4: required LicenseStatus status
  5: optional string decidedBy         // the deciding user's id
  6: optional string decidedAt         // RFC 3339
  7: optional string rejectionReason
}

struct Agent {
  1: required string id
  2: required string name
  3: required string email             // lower-case; links the agent to the sign-in with the same email
  4: required Office office
  5: required AgentStatus status
  6: required License license
  7: required string createdAt         // RFC 3339
  /** Active, verified and unexpired today: the agent's listings can be published. */
  8: required bool mayList
}

struct OnboardAgentRequest {
  1: required string name
  2: required string email
  3: required string officeId
  4: required LicenseInput license
}

struct AgentFilter {
  1: optional AgentStatus status
  2: optional string query             // matches the name or email
}

struct AgentPage {
  1: required list<Agent> items
  2: required common.PageInfo page
}

service BackofficeService extends common.HealthService {
  /** By name. */
  list<Office> listOffices(1: common.RequestContext rc)

  /** A new agent starts Onboarding with a Pending license. A taken email or license number is a field error. */
  Agent onboardAgent(1: common.RequestContext rc, 2: OnboardAgentRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)

  /** Newest first. */
  AgentPage listAgents(1: common.RequestContext rc, 2: AgentFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  Agent getAgent(1: common.RequestContext rc, 2: string agentId) throws (1: common.NotFound notFound)

  /** Trimmed and case-insensitive. property-go reads the listing agent with it. */
  Agent findAgentByEmail(1: common.RequestContext rc, 2: string email) throws (1: common.NotFound notFound)

  /** Pending -> Verified; the agent becomes Active. */
  Agent verifyLicense(1: common.RequestContext rc, 2: string agentId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** Pending -> Rejected, with a reason of 1-500 characters. */
  Agent rejectLicense(1: common.RequestContext rc, 2: string agentId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** Rejected -> Pending, with the corrected license. */
  Agent updateLicense(1: common.RequestContext rc, 2: string agentId, 3: LicenseInput license)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)
}
