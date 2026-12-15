package store

import (
	"context"
	"slices"
	"strings"
	"sync"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/platform/observability/audit"
)

// Memory is an in-process Store for tests.
type Memory struct {
	mu     sync.Mutex
	agents map[string]domain.Agent
	order  []string
	events []audit.Event
}

func NewMemory() *Memory {
	return &Memory{agents: map[string]domain.Agent{}}
}

func (m *Memory) Offices(context.Context) ([]domain.Office, error) {
	return slices.Clone(SeededOffices), nil
}

func (m *Memory) CreateAgent(_ context.Context, a domain.Agent, event audit.Event) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.taken(a, ""); err != nil {
		return err
	}
	m.agents[a.ID] = a
	m.order = append(m.order, a.ID)
	m.events = append(m.events, event)
	return nil
}

func (m *Memory) GetAgent(_ context.Context, id string) (domain.Agent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.agents[id]
	if !ok {
		return domain.Agent{}, ErrNotFound
	}
	return a, nil
}

func (m *Memory) FindAgentByEmail(_ context.Context, email string) (domain.Agent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	want := strings.ToLower(strings.TrimSpace(email))
	for _, a := range m.agents {
		if a.Email == want {
			return a, nil
		}
	}
	return domain.Agent{}, ErrNotFound
}

func (m *Memory) ListAgents(_ context.Context, f Filter, page, size int) ([]domain.Agent, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var matched []domain.Agent
	for i := len(m.order) - 1; i >= 0; i-- {
		if a := m.agents[m.order[i]]; matches(a, f) {
			matched = append(matched, a)
		}
	}
	start := min((page-1)*size, len(matched))
	end := min(start+size, len(matched))
	return matched[start:end], len(matched), nil
}

func (m *Memory) UpdateAgent(_ context.Context, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	a, ok := m.agents[id]
	if !ok {
		return domain.Agent{}, ErrNotFound
	}
	event, err := fn(&a)
	if err != nil {
		return domain.Agent{}, err
	}
	if event == nil {
		return a, nil
	}
	if err := m.taken(a, id); err != nil {
		return domain.Agent{}, err
	}
	m.agents[id] = a
	m.events = append(m.events, *event)
	return a, nil
}

// AuditEvents returns the audit events recorded so far (tests).
func (m *Memory) AuditEvents() []audit.Event {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}

// taken reports which unique value of a another agent (any but except) already holds.
func (m *Memory) taken(a domain.Agent, except string) error {
	for id, other := range m.agents {
		switch {
		case id == except:
		case other.Email == a.Email:
			return ErrEmailTaken
		case other.License.State == a.License.State && other.License.Number == a.License.Number:
			return ErrLicenseTaken
		}
	}
	return nil
}

func matches(a domain.Agent, f Filter) bool {
	if f.Status != "" && a.Status != f.Status {
		return false
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	return q == "" || strings.Contains(strings.ToLower(a.Name), q) || strings.Contains(a.Email, q)
}
