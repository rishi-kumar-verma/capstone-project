package handler

import (
	"context"
	"errors"
	"testing"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/transaction-go/internal/store"
)

const offerID = "6f1c2a4e-0000-4000-8000-000000000001"

// fakeOffers stands in for property-go.
type fakeOffers struct {
	offers map[string]*property.OfferWithListing
	err    error
	calls  int
}

func (f *fakeOffers) Get(_ context.Context, _ *common.RequestContext, id string) (*property.OfferWithListing, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if o, ok := f.offers[id]; ok {
		return o, nil
	}
	return nil, &common.NotFound{Message: "offer not found"}
}

func strp(s string) *string { return &s }

// acceptedOffer is Alex Buyer's $500,000 offer on Riley Agent's listing, accepted on 2027-01-05 (UTC).
func acceptedOffer(id string) *property.OfferWithListing {
	return &property.OfferWithListing{
		Offer: &property.Offer{
			ID: id, ListingId: "l-1", Buyer: &property.Party{Name: "Alex Buyer", Email: strp("alex@example.com")},
			Amount: &common.Money{AmountMinor: 50_000_000, Currency: "USD"}, Status: property.OfferStatus_ACCEPTED,
			ReceivedAt: "2027-01-04T10:00:00Z", DecidedAt: strp("2027-01-05T23:30:00Z"),
		},
		Listing: &property.Listing{
			ID: "l-1",
			Property: &property.Property{ID: "p-1", Address: "12 Harbour St", City: "Austin", State: "TX", PostalCode: "78701",
				Type: property.PropertyType_SINGLE_FAMILY},
			Agent:     &property.ListingAgent{AgentId: "a-1", Name: "Riley Agent", Email: "agent@brokerflow.example", Office: "Downtown"},
			Seller:    &property.Party{Name: "Sam Seller", Email: strp("sam@example.com")},
			ListPrice: &common.Money{AmountMinor: 51_200_000, Currency: "USD"}, Status: property.ListingStatus_UNDER_CONTRACT,
			CreatedAt: "2027-01-02T09:00:00Z", Offers: []*property.Offer{},
		},
	}
}

func newOfferClient(t *testing.T) (*transaction.TransactionServiceClient, *fakeOffers, *store.Memory) {
	t.Helper()
	offers := &fakeOffers{offers: map[string]*property.OfferWithListing{offerID: acceptedOffer(offerID)}}
	mem := store.NewMemory()
	return newServedClient(t, mem, offers, &fakeClosing{approved: true}), offers, mem
}

func openRequest(id, closing string) *transaction.CreateFromOfferRequest {
	return &transaction.CreateFromOfferRequest{OfferId: id, ClosingDate: common.ISODate(closing)}
}

func TestCreateTransactionFromOffer(t *testing.T) {
	c, _, mem := newOfferClient(t)
	got, err := c.CreateTransactionFromOffer(context.Background(), rc("open-1"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	d := got.Transaction
	if !got.Created || d.GetOfferId() != offerID || d.PropertyAddress != "12 Harbour St, Austin, TX 78701" || d.Office != "Downtown" ||
		d.AcceptedDate != "2027-01-05" || d.ClosingDate != "2027-02-15" || d.CoordinatorId != "coord-1" || len(d.Milestones) != 6 {
		t.Errorf("transaction = %+v", d)
	}
	want := []struct {
		role        transaction.PartyRole
		name, email string
	}{
		{transaction.PartyRole_BUYER, "Alex Buyer", "alex@example.com"},
		{transaction.PartyRole_SELLER, "Sam Seller", "sam@example.com"},
		{transaction.PartyRole_LISTING_AGENT, "Riley Agent", "agent@brokerflow.example"},
	}
	if len(d.Parties) != len(want) {
		t.Fatalf("parties = %+v", d.Parties)
	}
	for i, w := range want {
		if p := d.Parties[i]; p.Role != w.role || p.Name != w.name || p.GetEmail() != w.email {
			t.Errorf("party %d = %+v", i, p)
		}
	}
	events := mem.AuditEvents()
	if len(events) != 1 || events[0].Action != "transaction.create" || events[0].Details["offerId"] != offerID ||
		events[0].Details["address"] != "12 Harbour St, Austin, TX 78701" {
		t.Errorf("events = %+v", events)
	}
}

func TestCreateTransactionFromOffer_OncePerOffer(t *testing.T) {
	c, offers, mem := newOfferClient(t)
	ctx := context.Background()
	first, err := c.CreateTransactionFromOffer(ctx, rc("open-1"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	calls := offers.calls
	again, err := c.CreateTransactionFromOffer(ctx, rc("open-2"), openRequest(offerID, "2027-03-01"))
	if err != nil || again.Created || again.Transaction.ID != first.Transaction.ID || again.Transaction.ClosingDate != "2027-02-15" {
		t.Fatalf("second open = %+v, %v", again, err)
	}
	if offers.calls != calls || len(mem.AuditEvents()) != 1 {
		t.Errorf("the second open read property-go (%d calls) or recorded an event (%d)", offers.calls-calls, len(mem.AuditEvents()))
	}
	outsider := agentRC("open-3", "other@brokerflow.example")
	var conflict *common.Conflict
	if _, err := c.CreateTransactionFromOffer(ctx, outsider, openRequest(offerID, "2027-02-15")); !errors.As(err, &conflict) {
		t.Errorf("an agent outside the transaction: %v", err)
	}
	riley := agentRC("open-4", "agent@brokerflow.example")
	if mine, err := c.CreateTransactionFromOffer(ctx, riley, openRequest(offerID, "2027-02-15")); err != nil || mine.Created {
		t.Errorf("the listing agent sees it: %+v, %v", mine, err)
	}
}

func TestCreateTransactionFromOffer_Refusals(t *testing.T) {
	c, offers, mem := newOfferClient(t)
	ctx := context.Background()
	var notFound *common.NotFound
	var conflict *common.Conflict
	var invalid *common.ValidationError
	var unavailable *common.Unavailable

	if _, err := c.CreateTransactionFromOffer(ctx, rc("r-1"), openRequest("not-a-uuid", "2027-02-15")); !errors.As(err, &notFound) || offers.calls != 0 {
		t.Errorf("malformed id: %v (property-go calls %d)", err, offers.calls)
	}
	if _, err := c.CreateTransactionFromOffer(ctx, rc("r-2"), openRequest("6f1c2a4e-0000-4000-8000-000000000009", "2027-02-15")); !errors.As(err, &notFound) {
		t.Errorf("unknown offer: %v", err)
	}
	received := acceptedOffer("6f1c2a4e-0000-4000-8000-000000000002")
	received.Offer.Status, received.Offer.DecidedAt = property.OfferStatus_RECEIVED, nil
	offers.offers[received.Offer.ID] = received
	_, err := c.CreateTransactionFromOffer(ctx, rc("r-3"), openRequest(received.Offer.ID, "2027-02-15"))
	if !errors.As(err, &conflict) || conflict.Message != "Only an accepted offer can become a transaction." {
		t.Errorf("a received offer: %v", err)
	}
	_, err = c.CreateTransactionFromOffer(ctx, rc("r-4"), openRequest(offerID, "2027-01-10"))
	if !errors.As(err, &invalid) || len(invalid.Fields) != 1 || invalid.Fields[0].Field != "closingDate" {
		t.Errorf("closing too soon: %v", err)
	}
	offers.err = &common.Unavailable{Message: "property-go did not answer", Dependency: "property-go"}
	if _, err := c.CreateTransactionFromOffer(ctx, rc("r-5"), openRequest(offerID, "2027-02-15")); !errors.As(err, &unavailable) ||
		unavailable.Dependency != "property-go" {
		t.Errorf("property-go down: %v", err)
	}
	if len(mem.AuditEvents()) != 0 {
		t.Errorf("a refused open recorded events: %+v", mem.AuditEvents())
	}
}

func TestTransactionsForOffers(t *testing.T) {
	c, _, _ := newOfferClient(t)
	ctx := context.Background()
	opened, err := c.CreateTransactionFromOffer(ctx, rc("open-1"), openRequest(offerID, "2027-02-15"))
	if err != nil {
		t.Fatal(err)
	}
	got, err := c.TransactionsForOffers(ctx, rc("map-1"), []string{offerID, "6f1c2a4e-0000-4000-8000-000000000002", "not-a-uuid", ""})
	if err != nil || len(got) != 1 || got[offerID] != opened.Transaction.ID {
		t.Errorf("map = %v, %v", got, err)
	}
	if none, err := c.TransactionsForOffers(ctx, rc("map-2"), nil); err != nil || len(none) != 0 {
		t.Errorf("no ids = %v, %v", none, err)
	}
}
