// Package store persists agents, their licenses and the offices they join. Postgres is used in production;
// Memory backs fast tests. Both pass the same contract (contract_test.go).
package store

import (
	"context"
	"errors"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/platform/observability/audit"
)

var (
	ErrNotFound     = errors.New("agent not found")
	ErrEmailTaken   = errors.New("an agent with this email is already onboarded")
	ErrLicenseTaken = errors.New("this license is already registered")
)

// SeededOffices are the offices migration 00003 creates, in name order.
var SeededOffices = []domain.Office{
	{ID: "00000000-0000-4000-8000-000000000001", Name: "Downtown", Region: "Central"},
	{ID: "00000000-0000-4000-8000-000000000002", Name: "Uptown", Region: "North"},
	{ID: "00000000-0000-4000-8000-000000000003", Name: "Waterfront", Region: "South"},
}

// Filter narrows ListAgents. Zero values mean "any"; Query matches the name or email.
type Filter struct {
	Status domain.AgentStatus
	Query  string
}

// Store is the persistence port of backoffice-go.
type Store interface {
	// Offices lists the offices by name.
	Offices(ctx context.Context) ([]domain.Office, error)
	// CreateAgent inserts the agent, its license and event in one database transaction. When the email or the
	// license (state and number) is already registered it returns ErrEmailTaken or ErrLicenseTaken and saves nothing.
	CreateAgent(ctx context.Context, a domain.Agent, event audit.Event) error
	GetAgent(ctx context.Context, id string) (domain.Agent, error)
	// FindAgentByEmail matches the email trimmed and case-insensitively.
	FindAgentByEmail(ctx context.Context, email string) (domain.Agent, error)
	// ListAgents returns one page (1-based), newest first, and the total number of matches.
	ListAgents(ctx context.Context, f Filter, page, size int) ([]domain.Agent, int, error)
	// UpdateAgent loads the agent and lets fn change it. fn returns the change's audit event, or nil when nothing
	// changed; the change and its event are saved in one database transaction. A corrected license that another
	// agent holds returns ErrLicenseTaken and saves nothing.
	UpdateAgent(ctx context.Context, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error)
}
