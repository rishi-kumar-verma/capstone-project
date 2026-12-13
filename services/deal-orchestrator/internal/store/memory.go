package store

import (
	"context"
	"slices"
	"strings"
	"sync"

	"brokerflow/deal-orchestrator/internal/domain"
)

// Memory is an in-process Store for tests.
type Memory struct {
	mu        sync.Mutex
	deals     map[string]domain.Deal
	order     []string
	byRequest map[string]string
}

func NewMemory() *Memory {
	return &Memory{deals: map[string]domain.Deal{}, byRequest: map[string]string{}}
}

func (m *Memory) CreateDeal(_ context.Context, d domain.Deal, requestID string) (domain.Deal, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.byRequest[requestID]; ok && requestID != "" {
		return clone(m.deals[id]), true, nil
	}
	m.deals[d.ID] = clone(d)
	m.order = append(m.order, d.ID)
	if requestID != "" {
		m.byRequest[requestID] = d.ID
	}
	return clone(d), false, nil
}

func (m *Memory) GetDeal(_ context.Context, id string) (domain.Deal, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d, ok := m.deals[id]
	if !ok {
		return domain.Deal{}, ErrNotFound
	}
	return clone(d), nil
}

func (m *Memory) ListDeals(_ context.Context, f Filter, page, size int) ([]domain.Deal, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []domain.Deal
	for i := len(m.order) - 1; i >= 0; i-- {
		d := m.deals[m.order[i]]
		if matches(d, f) {
			matched = append(matched, clone(d))
		}
	}
	start := min((page-1)*size, len(matched))
	end := min(start+size, len(matched))
	return matched[start:end], len(matched), nil
}

func (m *Memory) UpdateDeal(_ context.Context, id string, fn func(*domain.Deal) (bool, error)) (domain.Deal, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	d, ok := m.deals[id]
	if !ok {
		return domain.Deal{}, ErrNotFound
	}
	d = clone(d)
	changed, err := fn(&d)
	if err != nil {
		return domain.Deal{}, err
	}
	if changed {
		m.deals[id] = clone(d)
	}
	return d, nil
}

func matches(d domain.Deal, f Filter) bool {
	if f.Status != 0 && d.Status != f.Status {
		return false
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	return q == "" ||
		strings.Contains(strings.ToLower(d.PropertyAddress), q) ||
		strings.Contains(strings.ToLower(d.Office), q)
}

func clone(d domain.Deal) domain.Deal {
	d.Parties = slices.Clone(d.Parties)
	d.Milestones = slices.Clone(d.Milestones)
	for i := range d.Milestones {
		d.Milestones[i].DependsOn = slices.Clone(d.Milestones[i].DependsOn)
	}
	return d
}
