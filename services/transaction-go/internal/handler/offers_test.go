package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

// stubProperty serves only getOffer; the embedded interface is nil.
type stubProperty struct {
	property.PropertyService
	offer *property.OfferWithListing
}

func (s stubProperty) GetOffer(_ context.Context, _ *common.RequestContext, offerID string) (*property.OfferWithListing, error) {
	if s.offer != nil && s.offer.Offer.ID == offerID {
		return s.offer, nil
	}
	return nil, &common.NotFound{Message: "offer not found"}
}

func TestPropertyOffers(t *testing.T) {
	accepted := acceptedOffer(offerID)
	opts := observability.Options{Name: "property-go", Version: "test", Processor: property.NewPropertyServiceProcessor(stubProperty{offer: accepted})}
	srv := httptest.NewServer(observability.NewHandler(opts))
	offers := PropertyOffers{Caller: observability.NewThriftCaller(srv.URL+"/thrift", 2*time.Second)}
	ctx := context.Background()

	got, err := offers.Get(ctx, rc("o-1"), offerID)
	if err != nil || got.Offer.Buyer.Name != "Alex Buyer" || got.Listing.Agent.Office != "Downtown" {
		t.Fatalf("offer = %+v, %v", got, err)
	}
	var notFound *common.NotFound
	if _, err := offers.Get(ctx, rc("o-2"), "6f1c2a4e-0000-4000-8000-000000000009"); !errors.As(err, &notFound) {
		t.Errorf("unknown offer: %v", err)
	}
	srv.Close()
	var unavailable *common.Unavailable
	if _, err := offers.Get(ctx, rc("o-3"), offerID); !errors.As(err, &unavailable) || unavailable.Dependency != "property-go" {
		t.Errorf("property-go stopped: %v", err)
	}
}
