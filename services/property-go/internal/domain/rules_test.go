package domain

import (
	"errors"
	"strings"
	"testing"
	"time"
)

var now = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

func intp(n int) *int           { return &n }
func floatp(f float64) *float64 { return &f }

func validRegistration() RegisterInput {
	return RegisterInput{
		Address: " 12 Harbour St ", City: "Austin", State: "tx", PostalCode: "78701", Type: SingleFamily,
		Bedrooms: intp(3), Bathrooms: floatp(2.5), SquareFeet: intp(1850),
		SellerName: "Sam Seller", SellerEmail: " Sam@Example.com ", ListPriceCents: 51_200_000, Currency: "USD",
	}
}

func TestValidateRegistration(t *testing.T) {
	l, errs := ValidateRegistration(validRegistration())
	if len(errs) > 0 {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if l.Status != Draft || l.Property.OneLine() != "12 Harbour St, Austin, TX 78701" || l.ListPriceCents != 51_200_000 {
		t.Errorf("listing = %+v", l)
	}
	if l.Seller != (Party{Name: "Sam Seller", Email: "sam@example.com"}) || *l.Property.Bathrooms != 2.5 {
		t.Errorf("seller = %+v, property = %+v", l.Seller, l.Property)
	}
}

func TestValidateRegistration_Errors(t *testing.T) {
	cases := map[string]struct {
		change         func(*RegisterInput)
		field, message string
	}{
		"blank address":     {func(in *RegisterInput) { in.Address = " " }, "address", "Enter the street address."},
		"long city":         {func(in *RegisterInput) { in.City = strings.Repeat("a", 61) }, "city", "Use at most 60 characters."},
		"state":             {func(in *RegisterInput) { in.State = "Texas" }, "state", "Use the two-letter state code, e.g. TX."},
		"zip":               {func(in *RegisterInput) { in.PostalCode = "7870" }, "postalCode", "Use the five-digit ZIP code."},
		"type":              {func(in *RegisterInput) { in.Type = "castle" }, "type", "Choose a property type."},
		"bedrooms":          {func(in *RegisterInput) { in.Bedrooms = intp(51) }, "bedrooms", "Use a number from 0 to 50."},
		"quarter bath":      {func(in *RegisterInput) { in.Bathrooms = floatp(1.25) }, "bathrooms", "Use whole or half baths from 0 to 50."},
		"square feet":       {func(in *RegisterInput) { in.SquareFeet = intp(0) }, "squareFeet", "Use a number from 1 to 100,000."},
		"seller":            {func(in *RegisterInput) { in.SellerName = "" }, "sellerName", "Enter the seller's name."},
		"seller email":      {func(in *RegisterInput) { in.SellerEmail = "sam" }, "sellerEmail", "Enter a valid email address."},
		"price under $1":    {func(in *RegisterInput) { in.ListPriceCents = 99 }, "listPrice", "Enter an amount from $1 to $100,000,000."},
		"price over $100 M": {func(in *RegisterInput) { in.ListPriceCents = MaxAmountCents + 1 }, "listPrice", "Enter an amount from $1 to $100,000,000."},
		"currency":          {func(in *RegisterInput) { in.Currency = "EUR" }, "listPrice", "Use US dollars."},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			in := validRegistration()
			c.change(&in)
			_, errs := ValidateRegistration(in)
			if len(errs) != 1 || errs[0] != (FieldError{Field: c.field, Message: c.message}) {
				t.Errorf("errors = %v, want %s: %s", errs, c.field, c.message)
			}
		})
	}
}

func TestValidateRegistration_OptionalFactsMayBeAbsent(t *testing.T) {
	in := validRegistration()
	in.Bedrooms, in.Bathrooms, in.SquareFeet, in.SellerEmail, in.Type = nil, nil, nil, "", Land
	if _, errs := ValidateRegistration(in); len(errs) > 0 {
		t.Errorf("errors = %v", errs)
	}
}

func TestValidateOffer(t *testing.T) {
	o, errs := ValidateOffer(OfferInput{BuyerName: " Alex Buyer ", AmountCents: 50_000_000, Currency: "USD"})
	if len(errs) > 0 || o.Status != Received || o.Buyer != (Party{Name: "Alex Buyer"}) || o.AmountCents != 50_000_000 {
		t.Errorf("offer = %+v, errors = %v", o, errs)
	}
	_, errs = ValidateOffer(OfferInput{BuyerName: "", BuyerEmail: "alex", AmountCents: 0, Currency: "USD"})
	fields := []string{}
	for _, e := range errs {
		fields = append(fields, e.Field)
	}
	if strings.Join(fields, ",") != "buyerName,buyerEmail,amount" {
		t.Errorf("fields = %v", fields)
	}
}

func TestValidateReason(t *testing.T) {
	if r, errs := ValidateReason("  Too low "); len(errs) > 0 || r != "Too low" {
		t.Errorf("reason = %q, %v", r, errs)
	}
	if _, errs := ValidateReason(""); len(errs) != 1 || errs[0] != (FieldError{Field: "reason", Message: "Give a reason."}) {
		t.Errorf("blank: %v", errs)
	}
	if _, errs := ValidateReason(strings.Repeat("x", 501)); len(errs) != 1 || errs[0].Message != "Use at most 500 characters." {
		t.Errorf("long: %v", errs)
	}
}

func listing(status ListingStatus, offers ...Offer) Listing {
	return Listing{ID: "l-1", Status: status, Offers: offers, OfferCount: len(offers)}
}

func offer(id string, status OfferStatus) Offer {
	return Offer{ID: id, ListingID: "l-1", Buyer: Party{Name: "Buyer " + id}, AmountCents: 100_000, Status: status}
}

func TestPublish(t *testing.T) {
	l := listing(Draft)
	if err := Publish(&l, now); err != nil || l.Status != Active || l.PublishedAt == nil || !l.PublishedAt.Equal(now) {
		t.Fatalf("publish: %+v, %v", l, err)
	}
	if err := Publish(&l, now); !errors.Is(err, ErrNotDraft) {
		t.Errorf("publishing twice: %v", err)
	}
}

func TestPublishRefusal(t *testing.T) {
	expires := time.Date(2028, 6, 30, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		agent AgentSnapshot
		want  string
	}{
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "verified", ExpiresOn: expires, MayList: true}, ""},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "pending", ExpiresOn: expires}, "Riley Agent's license is not verified"},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "rejected", ExpiresOn: expires}, "Riley Agent's license was rejected"},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "verified", ExpiresOn: time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC)},
			"Riley Agent's license expired on Jan 5, 2027"},
		{AgentSnapshot{Name: "Riley Agent", LicenseStatus: "verified", ExpiresOn: expires}, "Riley Agent is not an active agent"},
	}
	for _, c := range cases {
		if got := PublishRefusal(c.agent, now); got != c.want {
			t.Errorf("%+v: got %q, want %q", c.agent, got, c.want)
		}
	}
}

func TestRecordOffer(t *testing.T) {
	draft := listing(Draft)
	if err := RecordOffer(&draft, offer("o-1", Received)); !errors.Is(err, ErrNotActive) {
		t.Errorf("offer on a draft: %v", err)
	}
	active := listing(Active, offer("o-1", Received))
	if err := RecordOffer(&active, offer("o-2", Received)); err != nil {
		t.Fatal(err)
	}
	if active.OfferCount != 2 || active.Offers[0].ID != "o-2" {
		t.Errorf("offers = %+v", active.Offers)
	}
}

func TestAccept(t *testing.T) {
	l := listing(Active, offer("o-3", Received), offer("o-2", Rejected), offer("o-1", Received))
	rejected, err := Accept(&l, "o-1", now)
	if err != nil || rejected != 1 || l.Status != UnderContract {
		t.Fatalf("accept: rejected=%d status=%s err=%v", rejected, l.Status, err)
	}
	if o, _ := l.Offer("o-1"); o.Status != Accepted || o.DecidedAt == nil || o.DecisionReason != "" {
		t.Errorf("accepted offer = %+v", o)
	}
	if o, _ := l.Offer("o-3"); o.Status != Rejected || o.DecisionReason != AcceptedReason || o.DecidedAt == nil {
		t.Errorf("other offer = %+v", o)
	}
	if o, _ := l.Offer("o-2"); o.DecisionReason != "" || o.DecidedAt != nil {
		t.Errorf("an offer rejected before was changed: %+v", o)
	}
	if _, err := Accept(&l, "o-3", now); !errors.Is(err, ErrNotActive) {
		t.Errorf("accepting on a listing under contract: %v", err)
	}
	if _, err := Accept(&l, "o-9", now); !errors.Is(err, ErrOfferNotFound) {
		t.Errorf("unknown offer: %v", err)
	}
	if _, ok := l.Offer("o-9"); ok {
		t.Error("found an unknown offer")
	}
}

func TestReject(t *testing.T) {
	l := listing(Active, offer("o-1", Received), offer("o-2", Rejected))
	if err := Reject(&l, "o-1", "Too low", now); err != nil {
		t.Fatal(err)
	}
	if o, _ := l.Offer("o-1"); o.Status != Rejected || o.DecisionReason != "Too low" || l.Status != Active {
		t.Errorf("offer = %+v, listing %s", o, l.Status)
	}
	if err := Reject(&l, "o-2", "again", now); !errors.Is(err, ErrOfferDecided) {
		t.Errorf("rejecting twice: %v", err)
	}
}

func TestSell(t *testing.T) {
	l := listing(UnderContract, offer("o-1", Accepted), offer("o-2", Rejected))
	if changed, err := Sell(&l, "o-1"); err != nil || !changed || l.Status != Sold {
		t.Fatalf("sell: changed=%v status=%s err=%v", changed, l.Status, err)
	}
	if changed, err := Sell(&l, "o-1"); err != nil || changed || l.Status != Sold {
		t.Errorf("selling again: changed=%v status=%s err=%v", changed, l.Status, err)
	}
}

func TestSell_Refusals(t *testing.T) {
	cases := []struct {
		name    string
		l       Listing
		offerID string
		want    error
	}{
		{"draft", listing(Draft, offer("o-1", Received)), "o-1", ErrNotUnderContract},
		{"active", listing(Active, offer("o-1", Received)), "o-1", ErrNotUnderContract},
		{"a rejected offer", listing(UnderContract, offer("o-1", Accepted), offer("o-2", Rejected)), "o-2", ErrNotUnderContract},
		{"a sold listing, another offer", listing(Sold, offer("o-1", Accepted), offer("o-2", Rejected)), "o-2", ErrNotUnderContract},
		{"an unknown offer", listing(UnderContract, offer("o-1", Accepted)), "o-9", ErrOfferNotFound},
	}
	for _, c := range cases {
		before := c.l.Status
		if changed, err := Sell(&c.l, c.offerID); !errors.Is(err, c.want) || changed || c.l.Status != before {
			t.Errorf("%s: changed=%v status=%s err=%v, want %v", c.name, changed, c.l.Status, err, c.want)
		}
	}
}

func TestFormatDollars(t *testing.T) {
	for cents, want := range map[int64]string{
		0: "$0", 100: "$1", 51_200_000: "$512,000", 10_000_000_000: "$100,000,000", 123_456_789: "$1,234,567.89", -150: "-$1.50",
	} {
		if got := FormatDollars(cents); got != want {
			t.Errorf("FormatDollars(%d) = %q, want %q", cents, got, want)
		}
	}
}
