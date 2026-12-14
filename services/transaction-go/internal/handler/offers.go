package handler

import (
	"context"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

// Offers reads accepted offers from property-go. It answers the offer with its listing, common.NotFound,
// or common.Unavailable when property-go does not answer (ADR-010).
type Offers interface {
	Get(ctx context.Context, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error)
}

// PropertyOffers calls property-go over Thrift, forwarding the caller's RequestContext (and so their scope).
type PropertyOffers struct {
	Caller *observability.ThriftCaller
}

func (p PropertyOffers) Get(ctx context.Context, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error) {
	trans, err := p.Caller.Transport(ctx)
	if err != nil {
		return nil, observability.DependencyError("property-go", err)
	}
	defer func() { _ = trans.Close() }()
	offer, err := property.NewPropertyServiceClientFactory(trans, observability.BinaryProtocol).GetOffer(ctx, rc, offerID)
	if err != nil {
		return nil, observability.DependencyError("property-go", err)
	}
	return offer, nil
}
