package handler

import (
	"strings"
	"time"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/property-go/internal/domain"
)

var propertyTypes = map[property.PropertyType]domain.PropertyType{
	property.PropertyType_SINGLE_FAMILY: domain.SingleFamily,
	property.PropertyType_CONDO:         domain.Condo,
	property.PropertyType_TOWNHOUSE:     domain.Townhouse,
	property.PropertyType_MULTI_FAMILY:  domain.MultiFamily,
	property.PropertyType_LAND:          domain.Land,
}

var listingStatuses = map[domain.ListingStatus]property.ListingStatus{
	domain.Draft:         property.ListingStatus_DRAFT,
	domain.Active:        property.ListingStatus_ACTIVE,
	domain.UnderContract: property.ListingStatus_UNDER_CONTRACT,
	domain.Sold:          property.ListingStatus_SOLD,
}

var offerStatuses = map[domain.OfferStatus]property.OfferStatus{
	domain.Received: property.OfferStatus_RECEIVED,
	domain.Accepted: property.OfferStatus_ACCEPTED,
	domain.Rejected: property.OfferStatus_REJECTED,
}

func thriftType(t domain.PropertyType) property.PropertyType {
	for thriftValue, d := range propertyTypes {
		if d == t {
			return thriftValue
		}
	}
	return 0
}

// listingStatusOf maps a filter's status; ok is false for a value this service does not know.
func listingStatusOf(s property.ListingStatus) (domain.ListingStatus, bool) {
	for d, t := range listingStatuses {
		if t == s {
			return d, true
		}
	}
	return "", false
}

func toRegisterInput(req *property.RegisterPropertyRequest) domain.RegisterInput {
	in := domain.RegisterInput{
		Address: req.Address, City: req.City, State: req.State, PostalCode: req.PostalCode,
		Type: propertyTypes[req.Type], Bedrooms: intOf(req.Bedrooms), Bathrooms: req.Bathrooms, SquareFeet: intOf(req.SquareFeet),
		SellerName: req.GetSeller().GetName(), SellerEmail: req.GetSeller().GetEmail(),
	}
	if m := req.GetListPrice(); m != nil {
		in.ListPriceCents, in.Currency = m.AmountMinor, m.Currency
	}
	return in
}

func toOfferInput(req *property.RecordOfferRequest) domain.OfferInput {
	in := domain.OfferInput{BuyerName: req.GetBuyer().GetName(), BuyerEmail: req.GetBuyer().GetEmail()}
	if m := req.GetAmount(); m != nil {
		in.AmountCents, in.Currency = m.AmountMinor, m.Currency
	}
	return in
}

func money(cents int64) *common.Money {
	return &common.Money{AmountMinor: cents, Currency: domain.Currency}
}

func toThriftOffer(o domain.Offer) *property.Offer {
	out := &property.Offer{
		ID: o.ID, ListingId: o.ListingID, Buyer: &property.Party{Name: o.Buyer.Name, Email: ptr(o.Buyer.Email)},
		Amount: money(o.AmountCents), Status: offerStatuses[o.Status], ReceivedAt: rfc3339(o.ReceivedAt),
		DecisionReason: ptr(o.DecisionReason),
	}
	if o.DecidedAt != nil {
		out.DecidedAt = ptr(rfc3339(*o.DecidedAt))
	}
	return out
}

func toThriftListing(l domain.Listing) *property.Listing {
	p := l.Property
	out := &property.Listing{
		ID: l.ID,
		Property: &property.Property{
			ID: p.ID, Address: p.Address, City: p.City, State: p.State, PostalCode: p.PostalCode, Type: thriftType(p.Type),
			Bedrooms: int32Of(p.Bedrooms), Bathrooms: p.Bathrooms, SquareFeet: int32Of(p.SquareFeet),
		},
		Agent:      &property.ListingAgent{AgentId: l.Agent.ID, Name: l.Agent.Name, Email: l.Agent.Email, Office: l.Agent.Office},
		Seller:     &property.Party{Name: l.Seller.Name, Email: ptr(l.Seller.Email)},
		ListPrice:  money(l.ListPriceCents),
		Status:     listingStatuses[l.Status],
		OfferCount: count32(l.OfferCount),
		CreatedAt:  rfc3339(l.CreatedAt),
		Offers:     make([]*property.Offer, 0, len(l.Offers)),
	}
	if l.PublishedAt != nil {
		out.PublishedAt = ptr(rfc3339(*l.PublishedAt))
	}
	for _, o := range l.Offers {
		out.Offers = append(out.Offers, toThriftOffer(o))
	}
	return out
}

func toThriftOfferWithListing(ow domain.OfferWithListing) *property.OfferWithListing {
	return &property.OfferWithListing{Offer: toThriftOffer(ow.Offer), Listing: toThriftListing(ow.Listing)}
}

// snapshotOf reads what publishing needs to know about the listing agent.
func snapshotOf(a *backoffice.Agent) domain.AgentSnapshot {
	s := domain.AgentSnapshot{Name: a.GetName(), MayList: a.GetMayList()}
	if l := a.GetLicense(); l != nil {
		s.LicenseStatus = strings.ToLower(l.GetStatus().String())
		s.ExpiresOn, _ = time.Parse("2006-01-02", string(l.GetExpiresOn()))
	}
	return s
}

func toValidationError(message string, errs []domain.FieldError) *common.ValidationError {
	out := &common.ValidationError{Message: message}
	for _, e := range errs {
		out.Fields = append(out.Fields, &common.FieldError{Field: e.Field, Message: e.Message})
	}
	return out
}
