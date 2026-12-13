// Deal Orchestrator (Go): transaction lifecycle, milestone templates, deadline rules, status transitions.
// Owned records: Transaction (Deal), Milestone, Party.

include "common.thrift"

namespace go deal
namespace py brokerflow_contracts.deal

enum DealStatus {
  ACTIVE = 1
  CLOSED = 2
  CANCELLED = 3
}

enum PartyRole {
  BUYER = 1
  SELLER = 2
  BUYER_AGENT = 3
  LISTING_AGENT = 4
  LENDER = 5
}

enum MilestoneType {
  EARNEST_MONEY = 1
  INSPECTION = 2
  APPRAISAL = 3
  FINANCING = 4
  FINAL_WALKTHROUGH = 5
  CLOSING = 6
}

enum MilestoneStatus {
  PENDING = 1
  DONE = 2
}

/** Computed at read time (SRS FR-DL-06). */
enum MilestoneHealth {
  ON_TRACK = 1
  AT_RISK = 2
  OVERDUE = 3
  COMPLETE = 4
}

struct Party {
  1: PartyRole role
  2: string name
  3: optional string email
  4: optional string organization
}

struct Milestone {
  1: string id
  2: MilestoneType type
  3: string title
  4: common.ISODate dueDate
  5: string ownerRole
  6: MilestoneStatus status
  7: MilestoneHealth health
  8: list<MilestoneType> dependsOn
  9: optional string evidence
  10: optional string completedAt
  11: optional string completedBy
}

struct DealSummary {
  1: i32 total
  2: i32 done
  3: i32 atRisk
  4: i32 overdue
}

struct Deal {
  1: string id
  2: string propertyAddress
  3: string office
  4: string coordinatorId
  5: common.ISODate acceptedDate
  6: common.ISODate closingDate
  7: DealStatus status
  8: list<Party> parties
  9: list<Milestone> milestones
  10: DealSummary summary
  11: string createdAt
}

struct CreateDealRequest {
  1: string propertyAddress
  2: string office
  3: common.ISODate acceptedDate
  4: common.ISODate closingDate
  5: list<Party> parties
}

struct DealFilter {
  1: optional DealStatus status
  2: optional string query
}

struct DealPage {
  1: list<Deal> items
  2: common.PageInfo page
}

struct CompleteMilestoneRequest {
  1: string dealId
  2: string milestoneId
  3: optional string evidence
}

service DealService extends common.HealthService {
  /** rc.requestId doubles as the idempotency key. */
  Deal createDeal(1: common.RequestContext rc, 2: CreateDealRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)

  Deal getDeal(1: common.RequestContext rc, 2: string dealId)
    throws (1: common.NotFound notFound)

  DealPage listDeals(1: common.RequestContext rc, 2: DealFilter filter, 3: common.PageRequest page)

  Deal completeMilestone(1: common.RequestContext rc, 2: CompleteMilestoneRequest req)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)
}
