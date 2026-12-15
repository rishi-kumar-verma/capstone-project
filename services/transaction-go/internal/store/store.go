// Package store persists transactions. Postgres is used in production; Memory backs fast tests.
package store

import (
	"context"
	"errors"
	"time"

	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
)

// ErrNotFound is returned when a transaction does not exist or is outside the caller's scope.
var ErrNotFound = errors.New("transaction not found")

// Filter narrows ListTransactions. Zero values mean "any".
type Filter struct {
	Status domain.TransactionStatus
	Query  string
}

// Scope limits which transactions a caller may read or change (resource authorization).
// With Own set, only transactions where Email is the buyer's or listing agent are visible;
// an empty Email then matches nothing. Records outside the scope behave as missing.
type Scope struct {
	Own   bool
	Email string
}

// All is the unrestricted scope.
var All = Scope{}

// Allows reports whether d is inside the scope.
func (s Scope) Allows(d domain.Transaction) bool {
	return !s.Own || d.HasAgent(s.Email)
}

// Store is the persistence port of the Transaction Service.
type Store interface {
	// CreateTransaction inserts d and, only when it creates the row, event in the same database transaction.
	// When requestID was already used, or d.OfferID already has a transaction, it returns that transaction
	// and existed=true, and records nothing.
	CreateTransaction(ctx context.Context, d domain.Transaction, requestID string, event audit.Event) (created domain.Transaction, existed bool, err error)
	// TransactionForOffer returns the transaction opened from the offer, in any scope, or ErrNotFound.
	TransactionForOffer(ctx context.Context, offerID string) (domain.Transaction, error)
	// TransactionsForOffers maps each of the offers that has a transaction to its id. The ids must be valid UUIDs.
	TransactionsForOffers(ctx context.Context, offerIDs []string) (map[string]string, error)
	GetTransaction(ctx context.Context, scope Scope, id string) (domain.Transaction, error)
	// ListTransactions returns one page (1-based) ordered newest first, plus the total match count.
	ListTransactions(ctx context.Context, scope Scope, f Filter, page, size int) ([]domain.Transaction, int, error)
	// UpdateTransaction loads a transaction within scope and lets fn change it. fn returns the change's audit event,
	// or nil when nothing changed; the change and its event are saved in one database transaction.
	UpdateTransaction(ctx context.Context, scope Scope, id string, fn func(*domain.Transaction) (*audit.Event, error)) (domain.Transaction, error)
	// Stats counts the transactions in scope by status, and their ACTIVE milestones by health as of today.
	Stats(ctx context.Context, scope Scope, today time.Time) (domain.Stats, error)
}
