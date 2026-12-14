package store

import (
	"context"
	"slices"
	"strings"
	"sync"

	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// Memory is an in-process Store for tests.
type Memory struct {
	mu       sync.Mutex
	listings map[string]domain.Listing
	order    []string
	events   []audit.Event
}

func NewMemory() *Memory {
	return &Memory{listings: map[string]domain.Listing{}}
}

func (m *Memory) CreateListing(_ context.Context, l domain.Listing, event audit.Event) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	l = clone(l)
	l.OfferCount = len(l.Offers)
	m.listings[l.ID] = l
	m.order = append(m.order, l.ID)
	m.events = append(m.events, event)
	return nil
}

func (m *Memory) GetListing(_ context.Context, scope Scope, id string) (domain.Listing, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	l, ok := m.listings[id]
	if !ok || !scope.Allows(l) {
		return domain.Listing{}, ErrNotFound
	}
	return clone(l), nil
}

func (m *Memory) ListListings(_ context.Context, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []domain.Listing
	for i := len(m.order) - 1; i >= 0; i-- {
		if l := m.listings[m.order[i]]; scope.Allows(l) && matches(l, f) {
			l.Offers = nil
			matched = append(matched, l)
		}
	}
	start := min((page-1)*size, len(matched))
	end := min(start+size, len(matched))
	return matched[start:end], len(matched), nil
}

func (m *Memory) UpdateListing(_ context.Context, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	stored, ok := m.listings[id]
	if !ok || !scope.Allows(stored) {
		return domain.Listing{}, ErrNotFound
	}
	l := clone(stored)
	event, err := fn(&l)
	if err != nil {
		return domain.Listing{}, err
	}
	l.OfferCount = len(l.Offers)
	if event != nil {
		m.listings[id] = clone(l)
		m.events = append(m.events, *event)
	}
	return l, nil
}

func (m *Memory) ListingOfOffer(_ context.Context, offerID string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, l := range m.listings {
		if _, ok := l.Offer(offerID); ok {
			return id, nil
		}
	}
	return "", ErrNotFound
}

func (m *Memory) AcceptedOffers(_ context.Context, scope Scope, page, size int) ([]domain.OfferWithListing, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var accepted []domain.OfferWithListing
	for _, l := range m.listings {
		if !scope.Allows(l) {
			continue
		}
		for _, o := range l.Offers {
			if o.Status == domain.Accepted {
				listing := l
				listing.Offers = nil
				accepted = append(accepted, domain.OfferWithListing{Offer: o, Listing: listing})
			}
		}
	}
	slices.SortFunc(accepted, func(a, b domain.OfferWithListing) int {
		if c := b.Offer.DecidedAt.Compare(*a.Offer.DecidedAt); c != 0 {
			return c
		}
		return strings.Compare(a.Offer.ID, b.Offer.ID)
	})
	start := min((page-1)*size, len(accepted))
	end := min(start+size, len(accepted))
	return accepted[start:end], len(accepted), nil
}

// AuditEvents returns the audit events recorded so far (tests).
func (m *Memory) AuditEvents() []audit.Event {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}

func matches(l domain.Listing, f Filter) bool {
	if f.Status != "" && l.Status != f.Status {
		return false
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	if q == "" {
		return true
	}
	for _, field := range []string{l.Property.Address, l.Property.City, l.Property.PostalCode, l.Agent.Name} {
		if strings.Contains(strings.ToLower(field), q) {
			return true
		}
	}
	return false
}

func clone(l domain.Listing) domain.Listing {
	l.Offers = slices.Clone(l.Offers)
	return l
}
