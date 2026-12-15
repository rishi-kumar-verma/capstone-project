// Package store persists properties, their listings and the offers on them. Postgres is used in production;
// Memory backs fast tests. Both pass the same contract (contract_test.go).
package store

import (
	"context"
	"errors"
	"strings"

	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// ErrNotFound is returned when a listing or offer does not exist or is outside the caller's scope.
var ErrNotFound = errors.New("listing not found")

// Scope limits which listings a caller may read or change. With Own set, only listings whose agent has Email
// are visible; an empty Email then matches nothing. Listings outside the scope behave as missing.
type Scope struct {
	Own   bool
	Email string
}

// All is the unrestricted scope.
var All = Scope{}

// Allows reports whether l is inside the scope.
func (s Scope) Allows(l domain.Listing) bool {
	if !s.Own {
		return true
	}
	email := strings.TrimSpace(s.Email)
	return email != "" && strings.EqualFold(l.Agent.Email, email)
}

// Filter narrows ListListings. Zero values mean "any"; Query matches the address, city, ZIP code or agent name.
type Filter struct {
	Status domain.ListingStatus
	Query  string
}

// Store is the persistence port of property-go.
type Store interface {
	// CreateListing inserts the property, its listing and event in one database transaction.
	CreateListing(ctx context.Context, l domain.Listing, event audit.Event) error
	// GetListing returns a listing in scope with its offers, newest first.
	GetListing(ctx context.Context, scope Scope, id string) (domain.Listing, error)
	// ListListings returns one page (1-based), newest first, and the total; the listings carry OfferCount, not Offers.
	ListListings(ctx context.Context, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error)
	// UpdateListing locks a listing in scope and lets fn change it and its offers. fn returns the change's audit
	// event, or nil when nothing changed; the listing, its offers and the event are saved in one database transaction.
	UpdateListing(ctx context.Context, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error)
	// ListingOfOffer returns the id of the listing the offer was made on.
	ListingOfOffer(ctx context.Context, offerID string) (string, error)
	// AcceptedOffers returns one page of accepted offers on listings in scope, most recently accepted first, and the total.
	AcceptedOffers(ctx context.Context, scope Scope, page, size int) ([]domain.OfferWithListing, int, error)
}
