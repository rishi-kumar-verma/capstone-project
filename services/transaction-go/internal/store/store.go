// Package store persists transactions. Postgres is used in production; Memory backs fast tests.
package store

import (
	"context"
	"errors"

	"brokerflow/transaction-go/internal/domain"
)

// ErrNotFound is returned when a transaction does not exist.
var ErrNotFound = errors.New("transaction not found")

// Filter narrows ListTransactions. Zero values mean "any".
type Filter struct {
	Status domain.TransactionStatus
	Query  string
}

// Store is the persistence port of the Transaction Service.
type Store interface {
	// CreateTransaction inserts d. When requestID was already used, it returns the transaction created then and existed=true.
	CreateTransaction(ctx context.Context, d domain.Transaction, requestID string) (created domain.Transaction, existed bool, err error)
	GetTransaction(ctx context.Context, id string) (domain.Transaction, error)
	// ListTransactions returns one page (1-based) ordered newest first, plus the total match count.
	ListTransactions(ctx context.Context, f Filter, page, size int) ([]domain.Transaction, int, error)
	// UpdateTransaction loads a transaction, lets fn mutate it and saves it atomically when fn reports a change.
	UpdateTransaction(ctx context.Context, id string, fn func(*domain.Transaction) (bool, error)) (domain.Transaction, error)
}
