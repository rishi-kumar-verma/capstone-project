package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
	"brokerflow/property-go/internal/store"
)

// A fixed "today": the agents' licenses expire in 2028.
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

const rileyEmail = "agent@brokerflow.example"

// fakeAgents stands in for backoffice-go.
type fakeAgents struct {
	agents map[string]*backoffice.Agent
	err    error
	calls  int
}

func (f *fakeAgents) FindByEmail(_ context.Context, _ *common.RequestContext, email string) (*backoffice.Agent, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if a, ok := f.agents[strings.ToLower(strings.TrimSpace(email))]; ok {
		return a, nil
	}
	return nil, &common.NotFound{Message: "agent not found"}
}

func agent(name, email string, license backoffice.LicenseStatus) *backoffice.Agent {
	return &backoffice.Agent{
		ID: "a-" + strings.Split(email, "@")[0], Name: name, Email: email,
		Office: &backoffice.Office{ID: "o-1", Name: "Downtown", Region: "Central"},
		Status: backoffice.AgentStatus_ACTIVE, CreatedAt: "2027-01-01T00:00:00Z",
		License: &backoffice.License{State: "TX", Number: "TX-" + name[:1], ExpiresOn: "2028-06-30", Status: license},
		MayList: license == backoffice.LicenseStatus_VERIFIED,
	}
}

func newAgents() *fakeAgents {
	return &fakeAgents{agents: map[string]*backoffice.Agent{
		rileyEmail:                 agent("Riley Agent", rileyEmail, backoffice.LicenseStatus_VERIFIED),
		"casey@brokerflow.example": agent("Casey Lister", "casey@brokerflow.example", backoffice.LicenseStatus_VERIFIED),
		"nova@brokerflow.example":  agent("Nova New", "nova@brokerflow.example", backoffice.LicenseStatus_PENDING),
	}}
}

func newClient(t *testing.T, agents Agents) (*property.PropertyServiceClient, *store.Memory) {
	t.Helper()
	mem := store.NewMemory()
	opts := &observability.Options{Name: "property-go", Version: "test"}
	opts.Processor = property.NewPropertyServiceProcessor(New(mem, agents, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return property.NewPropertyServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil)), mem
}

var (
	riley = &common.RequestContext{RequestId: "req-riley", UserId: "u-agent", Role: "agent", Email: ptr(rileyEmail), Scope: ptr("own")}
	other = &common.RequestContext{RequestId: "req-other", UserId: "u-other", Role: "agent", Email: ptr("other@brokerflow.example"), Scope: ptr("own")}
	staff = &common.RequestContext{RequestId: "req-office", UserId: "u-office", Role: "office_manager", Scope: ptr("all")}
)

func usd(dollars int64) *common.Money {
	return &common.Money{AmountMinor: dollars * 100, Currency: "USD"}
}

func registerRequest(address, agentEmail string) *property.RegisterPropertyRequest {
	beds, baths := int32(3), 2.5
	return &property.RegisterPropertyRequest{
		Address: address, City: "Austin", State: "TX", PostalCode: "78701", Type: property.PropertyType_SINGLE_FAMILY,
		Bedrooms: &beds, Bathrooms: &baths, Seller: &property.Party{Name: "Sam Seller", Email: ptr("sam@example.com")},
		ListPrice: usd(512_000), AgentEmail: agentEmail,
	}
}

func register(t *testing.T, c *property.PropertyServiceClient, rc *common.RequestContext, address, agentEmail string) *property.Listing {
	t.Helper()
	l, err := c.RegisterProperty(context.Background(), rc, registerRequest(address, agentEmail))
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func publish(t *testing.T, c *property.PropertyServiceClient, rc *common.RequestContext, id string) *property.Listing {
	t.Helper()
	l, err := c.PublishListing(context.Background(), rc, id)
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func offerOn(t *testing.T, c *property.PropertyServiceClient, rc *common.RequestContext, listingID, buyer string, dollars int64) *property.Listing {
	t.Helper()
	l, err := c.RecordOffer(context.Background(), rc, &property.RecordOfferRequest{ListingId: listingID, Buyer: &property.Party{Name: buyer}, Amount: usd(dollars)})
	if err != nil {
		t.Fatal(err)
	}
	return l
}

func fieldErrors(err error) map[string]string {
	out := map[string]string{}
	var invalid *common.ValidationError
	if errors.As(err, &invalid) {
		for _, f := range invalid.Fields {
			out[f.Field] = f.Message
		}
	}
	return out
}

func conflictMessage(err error) string {
	var conflict *common.Conflict
	if errors.As(err, &conflict) {
		return conflict.Message
	}
	return ""
}

func isNotFound(err error) bool {
	var notFound *common.NotFound
	return errors.As(err, &notFound)
}

func TestHealth(t *testing.T) {
	c, _ := newClient(t, newAgents())
	got, err := c.Health(context.Background())
	if err != nil || got.Service != "property-go" || got.State != common.HealthState_OK {
		t.Fatalf("health = %+v, %v", got, err)
	}
}

func TestRegisterProperty(t *testing.T) {
	c, mem := newClient(t, newAgents())
	got := register(t, c, riley, "12 Harbour St", " AGENT@brokerflow.example ")
	if got.Status != property.ListingStatus_DRAFT || got.Agent.AgentId != "a-agent" || got.Agent.Name != "Riley Agent" ||
		got.Agent.Office != "Downtown" || got.ListPrice.AmountMinor != 51_200_000 || got.OfferCount != 0 || got.PublishedAt != nil {
		t.Errorf("listing = %+v", got)
	}
	if got.Property.GetBedrooms() != 3 || got.Property.GetBathrooms() != 2.5 || got.Property.SquareFeet != nil || got.Seller.GetEmail() != "sam@example.com" {
		t.Errorf("property = %+v, seller = %+v", got.Property, got.Seller)
	}
	events := mem.AuditEvents()
	if len(events) != 1 {
		t.Fatalf("events = %+v", events)
	}
	if e := events[0]; e.Action != "listing.register" || e.ResourceType != "listing" || e.ResourceID != got.ID ||
		e.Details["address"] != "12 Harbour St, Austin, TX 78701" || e.Details["agent"] != rileyEmail || e.Details["listPrice"] != "$512,000" {
		t.Errorf("event = %+v", e)
	}
}

func TestRegisterProperty_Refusals(t *testing.T) {
	agents := newAgents()
	c, _ := newClient(t, agents)
	ctx := context.Background()

	bad := registerRequest("12 Harbour St", rileyEmail)
	bad.City, bad.PostalCode = "", "787"
	_, err := c.RegisterProperty(ctx, riley, bad)
	if got := fieldErrors(err); got["city"] == "" || got["postalCode"] == "" || agents.calls != 0 {
		t.Errorf("invalid: %v (backoffice-go calls %d)", got, agents.calls)
	}
	_, err = c.RegisterProperty(ctx, riley, registerRequest("12 Harbour St", "casey@brokerflow.example"))
	if fieldErrors(err)["agentEmail"] != "You can only list your own properties." {
		t.Errorf("an agent naming someone else: %v", err)
	}
	_, err = c.RegisterProperty(ctx, staff, registerRequest("12 Harbour St", "nobody@brokerflow.example"))
	if fieldErrors(err)["agentEmail"] != "No onboarded agent has this email." {
		t.Errorf("unknown agent: %v", err)
	}
	if l := register(t, c, staff, "3 Pine Rd", "nova@brokerflow.example"); l.Status != property.ListingStatus_DRAFT {
		t.Errorf("a draft for an unverified agent: %+v", l)
	}
	agents.err = &common.Unavailable{Message: "backoffice-go did not answer", Dependency: "backoffice-go"}
	var unavailable *common.Unavailable
	if _, err := c.RegisterProperty(ctx, riley, registerRequest("12 Harbour St", rileyEmail)); !errors.As(err, &unavailable) ||
		unavailable.Dependency != "backoffice-go" {
		t.Errorf("backoffice-go down: %v", err)
	}
}

func TestPublishListing(t *testing.T) {
	agents := newAgents()
	c, mem := newClient(t, agents)
	ctx := context.Background()

	l := register(t, c, riley, "12 Harbour St", rileyEmail)
	callsBefore := agents.calls
	if _, err := c.PublishListing(ctx, other, l.ID); !isNotFound(err) || agents.calls != callsBefore {
		t.Errorf("another agent's listing: %v (backoffice-go calls %d)", err, agents.calls-callsBefore)
	}
	got := publish(t, c, riley, l.ID)
	if got.Status != property.ListingStatus_ACTIVE || got.PublishedAt == nil {
		t.Errorf("published = %+v", got)
	}
	if events := mem.AuditEvents(); events[len(events)-1].Action != "listing.publish" {
		t.Errorf("events = %+v", events)
	}
	if _, err := c.PublishListing(ctx, riley, l.ID); conflictMessage(err) != "Only a draft listing can be published." {
		t.Errorf("publishing twice: %v", err)
	}

	unverified := register(t, c, staff, "3 Pine Rd", "nova@brokerflow.example")
	if _, err := c.PublishListing(ctx, staff, unverified.ID); conflictMessage(err) != "Nova New's license is not verified." {
		t.Errorf("unverified agent: %v", err)
	}
	agents.err = &common.Unavailable{Message: "backoffice-go did not answer", Dependency: "backoffice-go"}
	var unavailable *common.Unavailable
	if _, err := c.PublishListing(ctx, staff, unverified.ID); !errors.As(err, &unavailable) {
		t.Errorf("backoffice-go down: %v", err)
	}
	if still, _ := c.GetListing(ctx, staff, unverified.ID); still.Status != property.ListingStatus_DRAFT {
		t.Errorf("a refused listing changed: %+v", still)
	}
	if _, err := c.PublishListing(ctx, staff, "not-a-uuid"); !isNotFound(err) {
		t.Errorf("malformed id: %v", err)
	}
}

func TestOffers(t *testing.T) {
	c, mem := newClient(t, newAgents())
	ctx := context.Background()
	l := register(t, c, riley, "12 Harbour St", rileyEmail)

	draftOffer := &property.RecordOfferRequest{ListingId: l.ID, Buyer: &property.Party{Name: "Alex Buyer"}, Amount: usd(500_000)}
	if _, err := c.RecordOffer(ctx, riley, draftOffer); conflictMessage(err) != "This listing is not active." {
		t.Errorf("offer on a draft: %v", err)
	}
	publish(t, c, riley, l.ID)
	if _, err := c.RecordOffer(ctx, riley, &property.RecordOfferRequest{ListingId: l.ID, Buyer: &property.Party{Name: ""}, Amount: usd(0)}); len(fieldErrors(err)) != 2 {
		t.Errorf("invalid offer: %v", err)
	}
	offerOn(t, c, riley, l.ID, "Alex Buyer", 500_000)
	withTwo := offerOn(t, c, riley, l.ID, "Blake Buyer", 505_000)
	if withTwo.OfferCount != 2 || len(withTwo.Offers) != 2 || withTwo.Offers[0].Buyer.Name != "Blake Buyer" {
		t.Fatalf("offers = %+v", withTwo.Offers)
	}
	alex, blake := withTwo.Offers[1], withTwo.Offers[0]

	accepted, err := c.AcceptOffer(ctx, riley, alex.ID)
	if err != nil || accepted.Status != property.ListingStatus_UNDER_CONTRACT {
		t.Fatalf("accept = %+v, %v", accepted, err)
	}
	for _, o := range accepted.Offers {
		switch o.ID {
		case alex.ID:
			if o.Status != property.OfferStatus_ACCEPTED || o.DecidedAt == nil {
				t.Errorf("accepted offer = %+v", o)
			}
		case blake.ID:
			if o.Status != property.OfferStatus_REJECTED || o.GetDecisionReason() != "Another offer was accepted" {
				t.Errorf("other offer = %+v", o)
			}
		}
	}
	events := mem.AuditEvents()
	if e := events[len(events)-1]; e.Action != "offer.accept" || e.Details["rejectedOffers"] != "1" || e.Details["buyer"] != "Alex Buyer" ||
		e.Details["amount"] != "$500,000" || e.Details["offerId"] != alex.ID {
		t.Errorf("event = %+v", e)
	}
	if _, err := c.AcceptOffer(ctx, riley, blake.ID); conflictMessage(err) != "This listing is not active." {
		t.Errorf("accepting under contract: %v", err)
	}
	if _, err := c.AcceptOffer(ctx, riley, "6f1c2a4e-0000-4000-8000-000000000009"); !isNotFound(err) {
		t.Errorf("unknown offer: %v", err)
	}
	if _, err := c.AcceptOffer(ctx, other, alex.ID); !isNotFound(err) {
		t.Errorf("another agent's offer: %v", err)
	}
}

func TestRejectOffer(t *testing.T) {
	c, mem := newClient(t, newAgents())
	ctx := context.Background()
	l := register(t, c, riley, "12 Harbour St", rileyEmail)
	publish(t, c, riley, l.ID)
	offer := offerOn(t, c, riley, l.ID, "Alex Buyer", 400_000).Offers[0]

	if _, err := c.RejectOffer(ctx, riley, offer.ID, " "); fieldErrors(err)["reason"] != "Give a reason." {
		t.Errorf("blank reason: %v", err)
	}
	got, err := c.RejectOffer(ctx, riley, offer.ID, "Too low")
	if err != nil || got.Status != property.ListingStatus_ACTIVE || got.Offers[0].Status != property.OfferStatus_REJECTED ||
		got.Offers[0].GetDecisionReason() != "Too low" {
		t.Fatalf("reject = %+v, %v", got, err)
	}
	if _, err := c.RejectOffer(ctx, riley, offer.ID, "again"); conflictMessage(err) != "This offer has already been decided." {
		t.Errorf("rejecting twice: %v", err)
	}
	events := mem.AuditEvents()
	if e := events[len(events)-1]; e.Action != "offer.reject" || e.Details["reason"] != "Too low" {
		t.Errorf("event = %+v", e)
	}
}

func TestMarkSold(t *testing.T) {
	c, mem := newClient(t, newAgents())
	ctx := context.Background()
	l := register(t, c, riley, "12 Harbour St", rileyEmail)
	publish(t, c, riley, l.ID)
	offerOn(t, c, riley, l.ID, "Alex Buyer", 500_000)
	withTwo := offerOn(t, c, riley, l.ID, "Blake Buyer", 505_000)
	alex, blake := withTwo.Offers[1], withTwo.Offers[0]

	if _, err := c.MarkSold(ctx, riley, alex.ID); conflictMessage(err) != "Only a listing under contract can be sold." {
		t.Errorf("selling an active listing: %v", err)
	}
	if _, err := c.AcceptOffer(ctx, riley, alex.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := c.MarkSold(ctx, riley, blake.ID); conflictMessage(err) != "Only a listing under contract can be sold." {
		t.Errorf("selling with a rejected offer: %v", err)
	}
	if _, err := c.MarkSold(ctx, riley, "6f1c2a4e-0000-4000-8000-000000000009"); !isNotFound(err) {
		t.Errorf("unknown offer: %v", err)
	}
	if _, err := c.MarkSold(ctx, other, alex.ID); !isNotFound(err) {
		t.Errorf("another agent's offer: %v", err)
	}
	before := len(mem.AuditEvents())

	sold, err := c.MarkSold(ctx, riley, alex.ID)
	if err != nil || sold.Status != property.ListingStatus_SOLD || sold.ID != l.ID || len(sold.Offers) != 2 {
		t.Fatalf("mark sold = %+v, %v", sold, err)
	}
	events := mem.AuditEvents()
	if len(events) != before+1 {
		t.Fatalf("events = %d, want %d", len(events), before+1)
	}
	if e := events[before]; e.Action != "listing.sell" || e.ResourceType != "listing" || e.ResourceID != l.ID ||
		e.Details["address"] != "12 Harbour St, Austin, TX 78701" || e.Details["offerId"] != alex.ID ||
		e.Details["buyer"] != "Alex Buyer" || e.Details["amount"] != "$500,000" {
		t.Errorf("event = %+v", e)
	}

	again, err := c.MarkSold(ctx, riley, alex.ID)
	if err != nil || again.Status != property.ListingStatus_SOLD || again.ID != l.ID {
		t.Fatalf("mark sold again = %+v, %v", again, err)
	}
	if len(mem.AuditEvents()) != before+1 {
		t.Error("selling again recorded another event")
	}
	if _, err := c.MarkSold(ctx, riley, blake.ID); conflictMessage(err) != "Only a listing under contract can be sold." {
		t.Errorf("selling a sold listing with a rejected offer: %v", err)
	}

	register(t, c, riley, "2 Elm St", rileyEmail)
	status := property.ListingStatus_SOLD
	if got, err := c.ListListings(ctx, riley, &property.ListingFilter{Status: &status}, nil); err != nil || got.Page.Total != 1 || got.Items[0].ID != l.ID {
		t.Errorf("sold filter = %+v, %v", got, err)
	}
}

func TestAcceptedOffers(t *testing.T) {
	c, _ := newClient(t, newAgents())
	ctx := context.Background()
	acceptOne := func(rc *common.RequestContext, address, agentEmail string) *property.Offer {
		l := register(t, c, rc, address, agentEmail)
		publish(t, c, rc, l.ID)
		o := offerOn(t, c, rc, l.ID, "Buyer of "+address, 300_000).Offers[0]
		if _, err := c.AcceptOffer(ctx, rc, o.ID); err != nil {
			t.Fatal(err)
		}
		return o
	}
	mine := acceptOne(riley, "1 Oak Ave", rileyEmail)
	acceptOne(staff, "2 Elm St", "casey@brokerflow.example")

	all, err := c.ListAcceptedOffers(ctx, staff, nil)
	if err != nil || all.Page.Total != 2 || len(all.Items) != 2 {
		t.Fatalf("accepted = %+v, %v", all, err)
	}
	for _, item := range all.Items {
		if item.Offer.Status != property.OfferStatus_ACCEPTED || len(item.Listing.Offers) != 0 || item.Listing.Property == nil {
			t.Errorf("item = %+v", item)
		}
	}
	own, _ := c.ListAcceptedOffers(ctx, riley, nil)
	if own.Page.Total != 1 || own.Items[0].Offer.ID != mine.ID {
		t.Errorf("own accepted = %+v", own)
	}
	got, err := c.GetOffer(ctx, staff, mine.ID)
	if err != nil || got.Offer.ID != mine.ID || got.Listing.Property.Address != "1 Oak Ave" || got.Listing.Agent.Email != rileyEmail {
		t.Errorf("get offer = %+v, %v", got, err)
	}
	if _, err := c.GetOffer(ctx, other, mine.ID); !isNotFound(err) {
		t.Errorf("another agent's offer: %v", err)
	}
	if _, err := c.GetOffer(ctx, staff, "not-a-uuid"); !isNotFound(err) {
		t.Errorf("malformed id: %v", err)
	}
}

func TestListListings(t *testing.T) {
	c, _ := newClient(t, newAgents())
	ctx := context.Background()
	oak := register(t, c, riley, "1 Oak Ave", rileyEmail)
	register(t, c, riley, "2 Elm St", rileyEmail)
	pine := register(t, c, staff, "3 Pine Rd", "casey@brokerflow.example")
	publish(t, c, riley, oak.ID)

	if mine, _ := c.ListListings(ctx, riley, nil, nil); mine.Page.Total != 2 {
		t.Errorf("own listings = %d", mine.Page.Total)
	}
	all, err := c.ListListings(ctx, staff, nil, nil)
	if err != nil || all.Page.Total != 3 || all.Items[0].ID != pine.ID {
		t.Errorf("all listings = %+v, %v", all, err)
	}
	active := property.ListingStatus_ACTIVE
	if got, _ := c.ListListings(ctx, staff, &property.ListingFilter{Status: &active}, nil); got.Page.Total != 1 || got.Items[0].ID != oak.ID {
		t.Errorf("active = %+v", got)
	}
	query := "pine"
	if got, _ := c.ListListings(ctx, staff, &property.ListingFilter{Query: &query}, nil); got.Page.Total != 1 {
		t.Errorf("by text = %+v", got)
	}
	unknown := property.ListingStatus(9)
	if got, _ := c.ListListings(ctx, staff, &property.ListingFilter{Status: &unknown}, nil); got.Page.Total != 0 || len(got.Items) != 0 {
		t.Errorf("unknown status = %+v", got)
	}
	if _, err := c.GetListing(ctx, riley, pine.ID); !isNotFound(err) {
		t.Errorf("another agent's listing: %v", err)
	}
}
