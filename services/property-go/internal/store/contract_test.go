package store

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// runStoreContract exercises any Store implementation with the same expectations.
// newStore also returns a reader for the audit events the store has recorded.
func runStoreContract(t *testing.T, newStore func(t *testing.T) (Store, func() []audit.Event)) {
	ctx := context.Background()
	caller := &common.RequestContext{RequestId: "req", UserId: "u-agent", Role: "agent"}
	riley := domain.ListingAgent{ID: uuid.NewString(), Name: "Riley Agent", Email: "agent@brokerflow.example", Office: "Downtown"}
	casey := domain.ListingAgent{ID: uuid.NewString(), Name: "Casey Lister", Email: "casey@brokerflow.example", Office: "Uptown"}
	rileyScope := Scope{Own: true, Email: "AGENT@brokerflow.example"}

	newListing := func(address string, agent domain.ListingAgent, created time.Time) domain.Listing {
		beds, baths := 3, 2.5
		return domain.Listing{
			ID: uuid.NewString(),
			Property: domain.Property{ID: uuid.NewString(), Address: address, City: "Austin", State: "TX", PostalCode: "78701",
				Type: domain.SingleFamily, Bedrooms: &beds, Bathrooms: &baths},
			Agent: agent, Seller: domain.Party{Name: "Sam Seller", Email: "sam@example.com"}, ListPriceCents: 51_200_000,
			Status: domain.Draft, CreatedAt: created.UTC().Truncate(time.Microsecond),
		}
	}
	eventFor := func(id, action string) audit.Event {
		return audit.New(ctx, caller, time.Now(), audit.Event{Source: "property-go", Action: action, ResourceType: "listing", ResourceID: id})
	}
	create := func(t *testing.T, s Store, l domain.Listing) {
		t.Helper()
		if err := s.CreateListing(ctx, l, eventFor(l.ID, "listing.register")); err != nil {
			t.Fatal(err)
		}
	}
	update := func(t *testing.T, s Store, id, action string, apply func(*domain.Listing) error) domain.Listing {
		t.Helper()
		l, err := s.UpdateListing(ctx, All, id, func(l *domain.Listing) (*audit.Event, error) {
			if err := apply(l); err != nil {
				return nil, err
			}
			e := eventFor(l.ID, action)
			return &e, nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	publish := func(l *domain.Listing) error { return domain.Publish(l, time.Now()) }
	offerOn := func(listingID, buyer string, at time.Time) domain.Offer {
		return domain.Offer{ID: uuid.NewString(), ListingID: listingID, Buyer: domain.Party{Name: buyer}, AmountCents: 50_000_000,
			Status: domain.Received, ReceivedAt: at.UTC().Truncate(time.Microsecond)}
	}
	addresses := func(listings []domain.Listing) []string {
		out := []string{}
		for _, l := range listings {
			out = append(out, l.Property.Address)
		}
		return out
	}

	t.Run("create and get round-trip, with the event", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		got, err := s.GetListing(ctx, All, l.ID)
		if err != nil {
			t.Fatal(err)
		}
		p := got.Property
		if p.ID != l.Property.ID || p.Address != "12 Harbour St" || p.Type != domain.SingleFamily || *p.Bedrooms != 3 ||
			*p.Bathrooms != 2.5 || p.SquareFeet != nil {
			t.Errorf("property = %+v", p)
		}
		if got.Agent != riley || got.Seller != l.Seller || got.ListPriceCents != 51_200_000 || got.Status != domain.Draft ||
			!got.CreatedAt.Equal(l.CreatedAt) || got.PublishedAt != nil || got.OfferCount != 0 || len(got.Offers) != 0 {
			t.Errorf("listing = %+v", got)
		}
		if e := events(); len(e) != 1 || e[0].Action != "listing.register" || e[0].ResourceID != l.ID {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("own scope sees only the agent's listings", func(t *testing.T) {
		s, _ := newStore(t)
		mine, theirs := newListing("1 Oak Ave", riley, time.Now()), newListing("2 Elm St", casey, time.Now())
		create(t, s, mine)
		create(t, s, theirs)
		if _, err := s.GetListing(ctx, rileyScope, mine.ID); err != nil {
			t.Errorf("own listing: %v", err)
		}
		if _, err := s.GetListing(ctx, rileyScope, theirs.ID); !errors.Is(err, ErrNotFound) {
			t.Errorf("another agent's listing: %v", err)
		}
		if _, err := s.UpdateListing(ctx, rileyScope, theirs.ID, func(*domain.Listing) (*audit.Event, error) { return nil, nil }); !errors.Is(err, ErrNotFound) {
			t.Errorf("update another agent's listing: %v", err)
		}
		if got, total, _ := s.ListListings(ctx, rileyScope, Filter{}, 1, 10); total != 1 || got[0].ID != mine.ID {
			t.Errorf("own list = %v", addresses(got))
		}
		if _, total, _ := s.ListListings(ctx, Scope{Own: true}, Filter{}, 1, 10); total != 0 {
			t.Errorf("own scope without an email sees %d listings", total)
		}
	})

	t.Run("offers are saved with the listing, newest first", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		update(t, s, l.ID, "listing.publish", publish)
		alex, blake := offerOn(l.ID, "Alex Buyer", time.Now().Add(-time.Minute)), offerOn(l.ID, "Blake Buyer", time.Now())
		for _, o := range []domain.Offer{alex, blake} {
			update(t, s, l.ID, "offer.record", func(l *domain.Listing) error { return domain.RecordOffer(l, o) })
		}
		got, err := s.GetListing(ctx, All, l.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.Status != domain.Active || got.PublishedAt == nil || got.OfferCount != 2 || len(got.Offers) != 2 ||
			got.Offers[0].ID != blake.ID || got.Offers[1].Buyer.Name != "Alex Buyer" {
			t.Errorf("listing = %+v", got)
		}

		accepted := update(t, s, l.ID, "offer.accept", func(l *domain.Listing) error {
			_, err := domain.Accept(l, alex.ID, time.Now())
			return err
		})
		if accepted.Status != domain.UnderContract || accepted.OfferCount != 2 {
			t.Errorf("after accept = %+v", accepted)
		}
		got, _ = s.GetListing(ctx, All, l.ID)
		a, _ := got.Offer(alex.ID)
		b, _ := got.Offer(blake.ID)
		if got.Status != domain.UnderContract || a.Status != domain.Accepted || a.DecidedAt == nil ||
			b.Status != domain.Rejected || b.DecisionReason != domain.AcceptedReason {
			t.Errorf("after accept, read back: %+v / %+v / %+v", got.Status, a, b)
		}

		if id, err := s.ListingOfOffer(ctx, alex.ID); err != nil || id != l.ID {
			t.Errorf("listing of offer = %q, %v", id, err)
		}
		for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
			if _, err := s.ListingOfOffer(ctx, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("listing of offer %s: %v", id, err)
			}
		}
		actions := []string{}
		for _, e := range events() {
			actions = append(actions, e.Action)
		}
		if !slices.Equal(actions, []string{"listing.register", "listing.publish", "offer.record", "offer.record", "offer.accept"}) {
			t.Errorf("actions = %v", actions)
		}
	})

	t.Run("a sold listing is saved and read back", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		update(t, s, l.ID, "listing.publish", publish)
		o := offerOn(l.ID, "Alex Buyer", time.Now())
		update(t, s, l.ID, "offer.record", func(l *domain.Listing) error { return domain.RecordOffer(l, o) })
		update(t, s, l.ID, "offer.accept", func(l *domain.Listing) error {
			_, err := domain.Accept(l, o.ID, time.Now())
			return err
		})
		update(t, s, l.ID, "listing.sell", func(l *domain.Listing) error {
			_, err := domain.Sell(l, o.ID)
			return err
		})
		got, err := s.GetListing(ctx, All, l.ID)
		if err != nil || got.Status != domain.Sold {
			t.Fatalf("read back = %+v, %v", got, err)
		}
		if sold, total, _ := s.ListListings(ctx, All, Filter{Status: domain.Sold}, 1, 10); total != 1 || sold[0].ID != l.ID {
			t.Errorf("sold list = %v", addresses(sold))
		}
		if e := events(); e[len(e)-1].Action != "listing.sell" {
			t.Errorf("events = %+v", e)
		}
	})

	t.Run("accepted offers, most recently accepted first, in scope", func(t *testing.T) {
		s, _ := newStore(t)
		acceptOne := func(agent domain.ListingAgent, address string, at time.Time) domain.Offer {
			l := newListing(address, agent, time.Now())
			create(t, s, l)
			update(t, s, l.ID, "listing.publish", publish)
			o := offerOn(l.ID, "Buyer of "+address, time.Now())
			update(t, s, l.ID, "offer.record", func(l *domain.Listing) error { return domain.RecordOffer(l, o) })
			update(t, s, l.ID, "offer.accept", func(l *domain.Listing) error {
				_, err := domain.Accept(l, o.ID, at)
				return err
			})
			return o
		}
		first := acceptOne(riley, "1 Oak Ave", time.Now().Add(-time.Hour))
		second := acceptOne(casey, "2 Elm St", time.Now())

		got, total, err := s.AcceptedOffers(ctx, All, 1, 10)
		if err != nil || total != 2 || len(got) != 2 || got[0].Offer.ID != second.ID || got[1].Offer.ID != first.ID {
			t.Fatalf("accepted = %+v total %d err %v", got, total, err)
		}
		if got[1].Listing.Property.Address != "1 Oak Ave" || got[1].Offer.Status != domain.Accepted || len(got[1].Listing.Offers) != 0 {
			t.Errorf("offer with listing = %+v", got[1])
		}
		mine, total, _ := s.AcceptedOffers(ctx, rileyScope, 1, 10)
		if total != 1 || mine[0].Offer.ID != first.ID {
			t.Errorf("own accepted = %+v", mine)
		}
		page2, _, _ := s.AcceptedOffers(ctx, All, 2, 1)
		if len(page2) != 1 || page2[0].Offer.ID != first.ID {
			t.Errorf("page 2 = %+v", page2)
		}
	})

	t.Run("list filters by status and text, newest first, in pages", func(t *testing.T) {
		s, _ := newStore(t)
		base := time.Now().Add(-time.Hour)
		oak, elm, pine := newListing("1 Oak Ave", riley, base), newListing("2 Elm St", riley, base.Add(time.Minute)),
			newListing("3 Pine Rd", casey, base.Add(2*time.Minute))
		for _, l := range []domain.Listing{oak, elm, pine} {
			create(t, s, l)
		}
		update(t, s, elm.ID, "listing.publish", publish)

		page1, total, err := s.ListListings(ctx, All, Filter{}, 1, 2)
		if err != nil || total != 3 || !slices.Equal(addresses(page1), []string{"3 Pine Rd", "2 Elm St"}) {
			t.Errorf("page 1 = %v total %d err %v", addresses(page1), total, err)
		}
		if page1[0].Offers != nil && len(page1[0].Offers) != 0 {
			t.Error("a list carries offers")
		}
		if page2, _, _ := s.ListListings(ctx, All, Filter{}, 2, 2); !slices.Equal(addresses(page2), []string{"1 Oak Ave"}) {
			t.Errorf("page 2 = %v", addresses(page2))
		}
		if active, _, _ := s.ListListings(ctx, All, Filter{Status: domain.Active}, 1, 10); !slices.Equal(addresses(active), []string{"2 Elm St"}) {
			t.Errorf("active = %v", addresses(active))
		}
		if byText, _, _ := s.ListListings(ctx, All, Filter{Query: "PINE"}, 1, 10); !slices.Equal(addresses(byText), []string{"3 Pine Rd"}) {
			t.Errorf("by address = %v", addresses(byText))
		}
		if byAgent, _, _ := s.ListListings(ctx, All, Filter{Query: "casey"}, 1, 10); !slices.Equal(addresses(byAgent), []string{"3 Pine Rd"}) {
			t.Errorf("by agent = %v", addresses(byAgent))
		}
	})

	t.Run("an update that fails or changes nothing saves nothing", func(t *testing.T) {
		s, events := newStore(t)
		l := newListing("12 Harbour St", riley, time.Now())
		create(t, s, l)
		boom := errors.New("boom")
		if _, err := s.UpdateListing(ctx, All, l.ID, func(l *domain.Listing) (*audit.Event, error) {
			l.Status = domain.Active
			return nil, boom
		}); !errors.Is(err, boom) {
			t.Errorf("err = %v", err)
		}
		if _, err := s.UpdateListing(ctx, All, l.ID, func(l *domain.Listing) (*audit.Event, error) {
			l.Status = domain.Active
			return nil, nil
		}); err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetListing(ctx, All, l.ID)
		if got.Status != domain.Draft || len(events()) != 1 {
			t.Errorf("status = %s, events = %d", got.Status, len(events()))
		}
	})

	t.Run("unknown listings are not found", func(t *testing.T) {
		s, _ := newStore(t)
		for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
			if _, err := s.GetListing(ctx, All, id); !errors.Is(err, ErrNotFound) {
				t.Errorf("get %s: %v", id, err)
			}
			if _, err := s.UpdateListing(ctx, All, id, func(*domain.Listing) (*audit.Event, error) { return nil, nil }); !errors.Is(err, ErrNotFound) {
				t.Errorf("update %s: %v", id, err)
			}
		}
	})
}
