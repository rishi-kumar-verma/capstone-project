// Property & Listings (Go): property records, listings, showings and offers.
// Owned records: Property, Listing, Showing, Offer.
// Phase 1 exposes health only; business operations are added here first, then regenerated.

include "common.thrift"

namespace go property
namespace py brokerflow_contracts.property

service PropertyService extends common.HealthService {
}
