package store

import (
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
)

// Memory is an in-process Store for tests.
type Memory struct {
	mu           sync.Mutex
	transactions map[string]domain.Transaction
	order        []string
	byRequest    map[string]string
	byOffer      map[string]string
	events       []audit.Event
}

func NewMemory() *Memory {
	return &Memory{transactions: map[string]domain.Transaction{}, byRequest: map[string]string{}, byOffer: map[string]string{}}
}

func (m *Memory) CreateTransaction(_ context.Context, d domain.Transaction, requestID string, event audit.Event) (domain.Transaction, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.byRequest[requestID]; ok && requestID != "" {
		return clone(m.transactions[id]), true, nil
	}
	if id, ok := m.byOffer[d.OfferID]; ok && d.OfferID != "" {
		return clone(m.transactions[id]), true, nil
	}
	m.transactions[d.ID] = clone(d)
	m.order = append(m.order, d.ID)
	if requestID != "" {
		m.byRequest[requestID] = d.ID
	}
	if d.OfferID != "" {
		m.byOffer[d.OfferID] = d.ID
	}
	m.events = append(m.events, event)
	return clone(d), false, nil
}

func (m *Memory) TransactionForOffer(_ context.Context, offerID string) (domain.Transaction, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	id, ok := m.byOffer[offerID]
	if !ok {
		return domain.Transaction{}, ErrNotFound
	}
	return clone(m.transactions[id]), nil
}

func (m *Memory) TransactionsForOffers(_ context.Context, offerIDs []string) (map[string]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]string{}
	for _, offerID := range offerIDs {
		if id, ok := m.byOffer[offerID]; ok {
			out[offerID] = id
		}
	}
	return out, nil
}

func (m *Memory) GetTransaction(_ context.Context, scope Scope, id string) (domain.Transaction, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d, ok := m.transactions[id]
	if !ok || !scope.Allows(d) {
		return domain.Transaction{}, ErrNotFound
	}
	return clone(d), nil
}

func (m *Memory) ListTransactions(_ context.Context, scope Scope, f Filter, page, size int) ([]domain.Transaction, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []domain.Transaction
	for i := len(m.order) - 1; i >= 0; i-- {
		d := m.transactions[m.order[i]]
		if scope.Allows(d) && matches(d, f) {
			matched = append(matched, clone(d))
		}
	}
	start := min((page-1)*size, len(matched))
	end := min(start+size, len(matched))
	return matched[start:end], len(matched), nil
}

func (m *Memory) UpdateTransaction(_ context.Context, scope Scope, id string, fn func(*domain.Transaction) (*audit.Event, error)) (domain.Transaction, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d, ok := m.transactions[id]
	if !ok || !scope.Allows(d) {
		return domain.Transaction{}, ErrNotFound
	}
	d = clone(d)
	event, err := fn(&d)
	if err != nil {
		return domain.Transaction{}, err
	}
	if event != nil {
		m.transactions[id] = clone(d)
		m.events = append(m.events, *event)
	}
	return d, nil
}

// AuditEvents returns the audit events recorded so far (tests).
func (m *Memory) AuditEvents() []audit.Event {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}

func (m *Memory) Stats(_ context.Context, scope Scope, today time.Time) (domain.Stats, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var visible []domain.Transaction
	for _, d := range m.transactions {
		if scope.Allows(d) {
			visible = append(visible, d)
		}
	}
	return domain.ComputeStats(visible, today), nil
}

func matches(d domain.Transaction, f Filter) bool {
	if f.Status != 0 && d.Status != f.Status {
		return false
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	return q == "" ||
		strings.Contains(strings.ToLower(d.PropertyAddress), q) ||
		strings.Contains(strings.ToLower(d.Office), q)
}

func clone(d domain.Transaction) domain.Transaction {
	d.Parties = slices.Clone(d.Parties)
	d.Milestones = slices.Clone(d.Milestones)
	for i := range d.Milestones {
		d.Milestones[i].DependsOn = slices.Clone(d.Milestones[i].DependsOn)
	}
	return d
}
