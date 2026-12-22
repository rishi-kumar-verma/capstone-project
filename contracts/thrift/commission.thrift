// Commission & Payout (Node.js): commission plans, the split and deduction rules, maker-checker approval and a
// payout instruction mock (ADR-014). Owned records: CommissionPlan, Calculation, Payout.
// Money is in minor units with its currency; percentages are basis points (7000 = 70%).

include "common.thrift"

namespace go commission
namespace py brokerflow_contracts.commission

enum CommissionStatus {
  DRAFT = 1
  SUBMITTED = 2
  APPROVED = 3
  REJECTED = 4
  PAYOUTS_GENERATED = 5
  PAID = 6
}

enum PayeeType {
  AGENT = 1
  REFERRAL = 2
}

enum PayoutStatus {
  GENERATED = 1
  PAID = 2
}

struct CommissionPlan {
  1: required string id
  2: required string name
  3: required i32 agentSplitBps
  4: required common.Money brokerageFee
  5: required i32 referralBps
}

struct CreatePlanRequest {
  1: required string name
  2: required i32 agentSplitBps
  3: required i64 brokerageFeeMinor
  4: required i32 referralBps
}

/** The numbers of one calculation, frozen when it was made. referral is zero without a referral payee. */
struct Breakdown {
  1: required common.Money salePrice
  2: required i32 rateBps
  3: required common.Money gross
  4: optional string referralPayee
  5: required i32 referralBps
  6: required common.Money referral
  7: required i32 agentSplitBps
  8: required common.Money agentShare
  9: required common.Money brokerageShare
  10: required common.Money brokerageFee
  11: required common.Money agentNet
  12: required common.Money brokerageTotal
}

struct Payout {
  1: required string id
  2: required PayeeType payeeType
  3: required string payee
  4: required common.Money amount
  5: required PayoutStatus status
  6: required string generatedAt       // RFC 3339
  7: optional string paidAt            // RFC 3339
  8: optional string paidBy            // user id
}

struct Commission {
  1: required string id
  2: required string transactionId
  3: required string propertyAddress
  4: required string agentId
  5: required string agentName
  6: required string planId
  7: required string planName
  8: required Breakdown breakdown
  9: required CommissionStatus status
  10: required string preparedBy       // user id
  11: required string preparedAt       // RFC 3339
  12: optional string submittedAt
  13: optional string decidedBy        // user id of the approver or rejecter
  14: optional string decidedAt
  15: optional string rejectionReason
  16: required list<Payout> payouts
}

/** A transaction's commission: the one that is not rejected, else the latest rejected one; unset before the first. */
struct CommissionView {
  1: optional Commission commission
}

struct CalculateRequest {
  1: required string transactionId
  2: required string planId
  3: required i32 rateBps
  4: optional string referralPayee
}

struct CommissionFilter {
  1: optional CommissionStatus status
}

struct CommissionPage {
  1: required list<Commission> items
  2: required common.PageInfo page
}

service CommissionService extends common.HealthService {
  /** Newest first. */
  list<CommissionPlan> listPlans(1: common.RequestContext rc)

  /** A repeat with the same request id returns the plan it made. */
  CommissionPlan createPlan(1: common.RequestContext rc, 2: CreatePlanRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)

  /** Under the caller's scope: "own" sees only commissions whose listing agent's email is the caller's. */
  CommissionView getCommission(1: common.RequestContext rc, 2: string transactionId)

  /** Newest first, under the caller's scope. */
  CommissionPage listCommissions(1: common.RequestContext rc, 2: CommissionFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  /** Reads the transaction and its accepted offer, then saves a draft (replacing a draft). A repeat with the same request id returns the original. */
  Commission calculate(1: common.RequestContext rc, 2: CalculateRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  Commission submit(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** Maker-checker: refused to whoever prepared the commission. */
  Commission approve(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** With a reason of 1-500 characters. Maker-checker as approve. */
  Commission reject(1: common.RequestContext rc, 2: string transactionId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** One payout for the agent's net and one for the referral, each only when above zero. */
  Commission generatePayouts(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** A mock: records that the payout was paid. When every payout is paid the commission is PAID. */
  Commission markPaid(1: common.RequestContext rc, 2: string transactionId, 3: string payoutId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)
}
