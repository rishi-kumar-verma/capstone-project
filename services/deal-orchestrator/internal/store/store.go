// Package store persists deals. Postgres is used in production; Memory backs fast tests.
package store

import (
	"context"
	"errors"

	"brokerflow/deal-orchestrator/internal/domain"
)

// ErrNotFound is returned when a deal does not exist.
var ErrNotFound = errors.New("deal not found")

// Filter narrows ListDeals. Zero values mean "any".
type Filter struct {
	Status domain.DealStatus
	Query  string
}

// Store is the persistence port of the Deal Orchestrator.
type Store interface {
	// CreateDeal inserts d. When requestID was already used, it returns the deal created then and existed=true.
	CreateDeal(ctx context.Context, d domain.Deal, requestID string) (created domain.Deal, existed bool, err error)
	GetDeal(ctx context.Context, id string) (domain.Deal, error)
	// ListDeals returns one page (1-based) ordered newest first, plus the total match count.
	ListDeals(ctx context.Context, f Filter, page, size int) ([]domain.Deal, int, error)
	// UpdateDeal loads a deal, lets fn mutate it and saves it atomically when fn reports a change.
	UpdateDeal(ctx context.Context, id string, fn func(*domain.Deal) (bool, error)) (domain.Deal, error)
}
