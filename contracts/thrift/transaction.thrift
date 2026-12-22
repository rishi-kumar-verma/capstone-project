// Transaction Service (Go): transaction lifecycle, milestone templates, deadline rules, status transitions.
// Owned records: Transaction, Milestone, Party.

include "common.thrift"

namespace go transaction
namespace py brokerflow_contracts.transaction

enum TransactionStatus {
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

struct TransactionSummary {
  1: i32 total
  2: i32 done
  3: i32 atRisk
  4: i32 overdue
}

struct Transaction {
  1: string id
  2: string propertyAddress
  3: string office
  4: string coordinatorId
  5: common.ISODate acceptedDate
  6: common.ISODate closingDate
  7: TransactionStatus status
  8: list<Party> parties
  9: list<Milestone> milestones
  10: TransactionSummary summary
  11: string createdAt
  /** The accepted offer in property-go this transaction was opened from; absent for the blank form's. */
  12: optional string offerId
}

struct CreateTransactionRequest {
  1: string propertyAddress
  2: string office
  3: common.ISODate acceptedDate
  4: common.ISODate closingDate
  5: list<Party> parties
}

struct CreateFromOfferRequest {
  1: required string offerId
  2: required common.ISODate closingDate
}

struct OpenedTransaction {
  1: required Transaction transaction
  /** False when the offer already had a transaction: this is that one. */
  2: required bool created
}

struct TransactionFilter {
  1: optional TransactionStatus status
  2: optional string query
}

struct TransactionPage {
  1: list<Transaction> items
  2: common.PageInfo page
}

/** Dashboard counts, limited to what the caller may read. */
struct TransactionStats {
  1: map<TransactionStatus, i32> byStatus
  /** Milestones of ACTIVE transactions only, health computed as of today. */
  2: map<MilestoneHealth, i32> milestonesByHealth
}

/** What a transaction still needs before its Closing milestone can be completed (ADR-013). */
struct ClosingReadiness {
  1: required bool ready
  /** Titles of the open milestones other than Closing, in template order. */
  2: required list<string> openMilestones
  3: required bool documentsApproved
  /** "Title search and commitment (Lone Star Title)", oldest first. */
  4: required list<string> openTasks
  /** How many tasks there are, open or done. */
  5: required i32 totalTasks
}

struct CompleteMilestoneRequest {
  1: string transactionId
  2: string milestoneId
  3: optional string evidence
}

service TransactionService extends common.HealthService {
  /** rc.requestId doubles as the idempotency key. */
  Transaction createTransaction(1: common.RequestContext rc, 2: CreateTransactionRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)

  Transaction getTransaction(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound)

  TransactionPage listTransactions(1: common.RequestContext rc, 2: TransactionFilter filter, 3: common.PageRequest page)

  /**
   * Closing also needs the compliance file approved and the partner tasks done, and marks the listing sold
   * in property-go before the sale closes.
   */
  Transaction completeMilestone(1: common.RequestContext rc, 2: CompleteMilestoneRequest req)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** Reads compliance-node and partner-python at that moment. */
  ClosingReadiness getClosingReadiness(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Unavailable unavailable)

  TransactionStats getStats(1: common.RequestContext rc)

  /**
   * Opens the transaction for an accepted offer, reading it from property-go at that moment (ADR-010).
   * One transaction per offer: a second call returns the first, with created = false.
   */
  OpenedTransaction createTransactionFromOffer(1: common.RequestContext rc, 2: CreateFromOfferRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /**
   * offerId -> transactionId for the given offers that already have a transaction (at most 100 ids are read).
   * Not scoped: it returns ids only, for offers the caller has already read from property-go under their own scope.
   */
  map<string, string> transactionsForOffers(1: common.RequestContext rc, 2: list<string> offerIds)
}
