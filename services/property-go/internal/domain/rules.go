package domain

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var (
	ErrNotDraft      = errors.New("listing is not a draft")
	ErrNotActive     = errors.New("listing is not active")
	ErrOfferNotFound = errors.New("offer not found")
	ErrOfferDecided  = errors.New("offer already decided")
	// ErrNotUnderContract also covers an offer that is not the accepted one.
	ErrNotUnderContract = errors.New("listing is not under contract")
)

const (
	// MinAmountCents and MaxAmountCents bound asking prices and offers: $1 to $100,000,000.
	MinAmountCents int64 = 100
	MaxAmountCents int64 = 10_000_000_000
	// AcceptedReason is recorded on the offers that accepting another one rejects.
	AcceptedReason = "Another offer was accepted"

	maxAddressLength = 120
	maxCityLength    = 60
	maxNameLength    = 100
	maxEmailLength   = 200
	maxReasonLength  = 500
)

var (
	statePattern  = regexp.MustCompile(`^[A-Z]{2}$`)
	postalPattern = regexp.MustCompile(`^[0-9]{5}$`)
)

// RegisterInput is an unvalidated property registration.
type RegisterInput struct {
	Address        string
	City           string
	State          string
	PostalCode     string
	Type           PropertyType
	Bedrooms       *int
	Bathrooms      *float64
	SquareFeet     *int
	SellerName     string
	SellerEmail    string
	ListPriceCents int64
	Currency       string
}

// OfferInput is an unvalidated offer.
type OfferInput struct {
	BuyerName   string
	BuyerEmail  string
	AmountCents int64
	Currency    string
}

type errorList []FieldError

func (e *errorList) add(field, message string) {
	*e = append(*e, FieldError{Field: field, Message: message})
}

// ValidateRegistration checks a registration and returns a Draft listing with the property, seller and asking
// price (the caller sets the ids, the agent and CreatedAt), or the field errors.
func ValidateRegistration(in RegisterInput) (Listing, []FieldError) {
	var errs errorList
	p := Property{
		Address: strings.TrimSpace(in.Address), City: strings.TrimSpace(in.City),
		State: strings.ToUpper(strings.TrimSpace(in.State)), PostalCode: strings.TrimSpace(in.PostalCode),
		Type: in.Type, Bedrooms: in.Bedrooms, Bathrooms: in.Bathrooms, SquareFeet: in.SquareFeet,
	}
	text(&errs, "address", p.Address, maxAddressLength, "Enter the street address.")
	text(&errs, "city", p.City, maxCityLength, "Enter the city.")
	if !statePattern.MatchString(p.State) {
		errs.add("state", "Use the two-letter state code, e.g. TX.")
	}
	if !postalPattern.MatchString(p.PostalCode) {
		errs.add("postalCode", "Use the five-digit ZIP code.")
	}
	if !p.Type.Valid() {
		errs.add("type", "Choose a property type.")
	}
	if b := p.Bedrooms; b != nil && (*b < 0 || *b > 50) {
		errs.add("bedrooms", "Use a number from 0 to 50.")
	}
	// A NaN fails the halves test too.
	if b := p.Bathrooms; b != nil && (*b < 0 || *b > 50 || *b*2 != math.Trunc(*b*2)) {
		errs.add("bathrooms", "Use whole or half baths from 0 to 50.")
	}
	if s := p.SquareFeet; s != nil && (*s < 1 || *s > 100_000) {
		errs.add("squareFeet", "Use a number from 1 to 100,000.")
	}
	seller := Party{Name: strings.TrimSpace(in.SellerName), Email: strings.ToLower(strings.TrimSpace(in.SellerEmail))}
	text(&errs, "sellerName", seller.Name, maxNameLength, "Enter the seller's name.")
	if seller.Email != "" && !validEmail(seller.Email) {
		errs.add("sellerEmail", "Enter a valid email address.")
	}
	amount(&errs, "listPrice", in.ListPriceCents, in.Currency)
	return Listing{Property: p, Seller: seller, ListPriceCents: in.ListPriceCents, Status: Draft}, errs
}

// ValidateOffer checks an offer and returns it Received (the caller sets the ids and ReceivedAt), or the field errors.
func ValidateOffer(in OfferInput) (Offer, []FieldError) {
	var errs errorList
	buyer := Party{Name: strings.TrimSpace(in.BuyerName), Email: strings.ToLower(strings.TrimSpace(in.BuyerEmail))}
	text(&errs, "buyerName", buyer.Name, maxNameLength, "Enter the buyer's name.")
	if buyer.Email != "" && !validEmail(buyer.Email) {
		errs.add("buyerEmail", "Enter a valid email address.")
	}
	amount(&errs, "amount", in.AmountCents, in.Currency)
	return Offer{Buyer: buyer, AmountCents: in.AmountCents, Status: Received}, errs
}

// ValidateReason checks the reason for rejecting an offer.
func ValidateReason(reason string) (string, []FieldError) {
	var errs errorList
	r := strings.TrimSpace(reason)
	text(&errs, "reason", r, maxReasonLength, "Give a reason.")
	return r, errs
}

// Publish makes a draft listing Active. Whether its agent may list is decided before, with PublishRefusal.
func Publish(l *Listing, now time.Time) error {
	if l.Status != Draft {
		return ErrNotDraft
	}
	at := now.UTC()
	l.Status, l.PublishedAt = Active, &at
	return nil
}

// PublishRefusal says why the listing agent's listing cannot be published today, or "" when it can.
// backoffice-go decides (MayList); this only explains.
func PublishRefusal(a AgentSnapshot, today time.Time) string {
	switch {
	case a.MayList:
		return ""
	case a.LicenseStatus == "rejected":
		return a.Name + "'s license was rejected"
	case a.LicenseStatus != "verified":
		return a.Name + "'s license is not verified"
	case a.ExpiresOn.Before(DateOnly(today)):
		return a.Name + "'s license expired on " + a.ExpiresOn.Format("Jan 2, 2006")
	}
	return a.Name + " is not an active agent"
}

// RecordOffer adds a validated offer to an Active listing, newest first.
func RecordOffer(l *Listing, o Offer) error {
	if l.Status != Active {
		return ErrNotActive
	}
	l.Offers = append([]Offer{o}, l.Offers...)
	l.OfferCount = len(l.Offers)
	return nil
}

// Accept accepts a received offer: the listing goes under contract and every other received offer is rejected
// with AcceptedReason. It returns how many offers that rejected.
func Accept(l *Listing, offerID string, now time.Time) (int, error) {
	i, err := openOffer(l, offerID)
	if err != nil {
		return 0, err
	}
	at := now.UTC()
	rejected := 0
	for j := range l.Offers {
		switch {
		case j == i:
			l.Offers[j].Status, l.Offers[j].DecidedAt = Accepted, &at
		case l.Offers[j].Status == Received:
			l.Offers[j].Status, l.Offers[j].DecidedAt, l.Offers[j].DecisionReason = Rejected, &at, AcceptedReason
			rejected++
		}
	}
	l.Status = UnderContract
	return rejected, nil
}

// Reject rejects a received offer with a validated reason; the listing stays Active.
func Reject(l *Listing, offerID, reason string, now time.Time) error {
	i, err := openOffer(l, offerID)
	if err != nil {
		return err
	}
	at := now.UTC()
	l.Offers[i].Status, l.Offers[i].DecidedAt, l.Offers[i].DecisionReason = Rejected, &at, reason
	return nil
}

// Sell marks the listing sold when offerID is its accepted offer. changed is false when it already was, so
// closing a sale twice is harmless.
func Sell(l *Listing, offerID string) (changed bool, err error) {
	o, ok := l.Offer(offerID)
	switch {
	case !ok:
		return false, ErrOfferNotFound
	case o.Status != Accepted:
		return false, ErrNotUnderContract
	case l.Status == Sold:
		return false, nil
	case l.Status != UnderContract:
		return false, ErrNotUnderContract
	}
	l.Status = Sold
	return true, nil
}

// openOffer finds an offer that can still be decided: Received, on an Active listing.
func openOffer(l *Listing, offerID string) (int, error) {
	i := slices.IndexFunc(l.Offers, func(o Offer) bool { return o.ID == offerID })
	switch {
	case i < 0:
		return -1, ErrOfferNotFound
	case l.Status != Active:
		return -1, ErrNotActive
	case l.Offers[i].Status != Received:
		return -1, ErrOfferDecided
	}
	return i, nil
}

// FormatDollars formats cents as "$512,000", or "$512,000.50" when there are cents.
func FormatDollars(cents int64) string {
	sign := ""
	if cents < 0 {
		sign, cents = "-", -cents
	}
	digits := strconv.FormatInt(cents/100, 10)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "," + digits[i:]
	}
	if rest := cents % 100; rest != 0 {
		return fmt.Sprintf("%s$%s.%02d", sign, digits, rest)
	}
	return sign + "$" + digits
}

func text(errs *errorList, field, value string, maxLength int, missing string) {
	switch {
	case value == "":
		errs.add(field, missing)
	case len(value) > maxLength:
		errs.add(field, fmt.Sprintf("Use at most %d characters.", maxLength))
	}
}

func amount(errs *errorList, field string, cents int64, currency string) {
	switch {
	case currency != Currency:
		errs.add(field, "Use US dollars.")
	case cents < MinAmountCents || cents > MaxAmountCents:
		errs.add(field, "Enter an amount from $1 to $100,000,000.")
	}
}

func validEmail(s string) bool {
	at := strings.Index(s, "@")
	return len(s) <= maxEmailLength && at > 0 && at < len(s)-1 && !strings.ContainsAny(s, " \t\r\n")
}
