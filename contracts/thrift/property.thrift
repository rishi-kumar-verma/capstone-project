// Property & Listings (Go): property records, listings, showings and offers.
// Owned records: Property, Listing, Showing, Offer.
// Phase 2, slice 2: registering properties, publishing listings and deciding offers (demo steps 3-6).

include "common.thrift"

namespace go property
namespace py brokerflow_contracts.property

enum PropertyType {
  SINGLE_FAMILY = 1
  CONDO = 2
  TOWNHOUSE = 3
  MULTI_FAMILY = 4
  LAND = 5
}

enum ListingStatus {
  DRAFT = 1
  ACTIVE = 2
  UNDER_CONTRACT = 3
  SOLD = 4
}

enum OfferStatus {
  RECEIVED = 1
  ACCEPTED = 2
  REJECTED = 3
}

struct Property {
  1: required string id
  2: required string address
  3: required string city
  4: required string state             // two letters
  5: required string postalCode        // five digits
  6: required PropertyType type
  7: optional i32 bedrooms
  8: optional double bathrooms         // whole or half
  9: optional i32 squareFeet
}

/** A buyer or a seller. */
struct Party {
  1: required string name
  2: optional string email
}

/** The agent's record in backoffice-go, copied when the property is registered. */
struct ListingAgent {
  1: required string agentId
  2: required string name
  3: required string email
  4: required string office
}

struct Offer {
  1: required string id
  2: required string listingId
  3: required Party buyer
  4: required common.Money amount
  5: required OfferStatus status
  6: required string receivedAt        // RFC 3339
  7: optional string decidedAt         // RFC 3339
  8: optional string decisionReason
}

struct Listing {
  1: required string id
  2: required Property property
  3: required ListingAgent agent
  4: required Party seller
  5: required common.Money listPrice
  6: required ListingStatus status
  7: required i32 offerCount
  8: required string createdAt         // RFC 3339
  9: optional string publishedAt       // RFC 3339
  /** Newest first. Filled by getListing and the operations that change a listing; empty in lists. */
  10: required list<Offer> offers
}

struct RegisterPropertyRequest {
  1: required string address
  2: required string city
  3: required string state
  4: required string postalCode
  5: required PropertyType type
  6: optional i32 bedrooms
  7: optional double bathrooms
  8: optional i32 squareFeet
  9: required Party seller
  10: required common.Money listPrice
  /** The listing agent's email. With "own" scope it must be the caller's. */
  11: required string agentEmail
}

struct RecordOfferRequest {
  1: required string listingId
  2: required Party buyer
  3: required common.Money amount
}

struct ListingFilter {
  1: optional ListingStatus status
  2: optional string query             // matches the address, city, ZIP code or agent name
}

struct ListingPage {
  1: required list<Listing> items
  2: required common.PageInfo page
}

/** An offer with its listing; the listing's offers list is empty. */
struct OfferWithListing {
  1: required Offer offer
  2: required Listing listing
}

struct OfferPage {
  1: required list<OfferWithListing> items
  2: required common.PageInfo page
}

/**
 * With "own" scope (agents), only listings whose agent has the caller's email exist; others answer NotFound.
 * Registering and publishing read the agent from backoffice-go and answer Unavailable when it does not answer.
 */
service PropertyService extends common.HealthService {
  /** Saves a Draft listing. An unknown listing agent is a field error on agentEmail. */
  Listing registerProperty(1: common.RequestContext rc, 2: RegisterPropertyRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Unavailable unavailable)

  /** Newest first. */
  ListingPage listListings(1: common.RequestContext rc, 2: ListingFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  Listing getListing(1: common.RequestContext rc, 2: string listingId) throws (1: common.NotFound notFound)

  /** Draft -> Active, when backoffice-go says the listing agent may list. */
  Listing publishListing(1: common.RequestContext rc, 2: string listingId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** On an Active listing only. */
  Listing recordOffer(1: common.RequestContext rc, 2: RecordOfferRequest req)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** The listing goes under contract; its other received offers are rejected ("Another offer was accepted"). */
  Listing acceptOffer(1: common.RequestContext rc, 2: string offerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /**
   * Under contract -> Sold, for the listing whose accepted offer this is (ADR-013). transaction-go calls it as the
   * sale closes. Doing it again changes nothing.
   */
  Listing markSold(1: common.RequestContext rc, 2: string offerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)

  /** With a reason of 1-500 characters. */
  Listing rejectOffer(1: common.RequestContext rc, 2: string offerId, 3: string reason)
    throws (1: common.NotFound notFound, 2: common.ValidationError invalid, 3: common.Conflict conflict)

  /** Accepted offers, most recently accepted first. */
  OfferPage listAcceptedOffers(1: common.RequestContext rc, 2: common.PageRequest page)

  OfferWithListing getOffer(1: common.RequestContext rc, 2: string offerId) throws (1: common.NotFound notFound)
}
