// Package handler implements the generated BackofficeService Thrift interface on top of the domain and store.
package handler

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/backoffice-go/internal/store"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
)

// Handler serves BackofficeService.
type Handler struct {
	store store.Store
	opts  *observability.Options
	now   func() time.Time
	log   *slog.Logger
}

var _ backoffice.BackofficeService = (*Handler)(nil)

// New builds a handler. opts is read at call time so Health reflects the final Options.
func New(s store.Store, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Handler{store: s, opts: opts, now: now, log: log}
}

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}

func (h *Handler) ListOffices(ctx context.Context, _ *common.RequestContext) ([]*backoffice.Office, error) {
	offices, err := h.store.Offices(ctx)
	if err != nil {
		return nil, h.internal(ctx, "list offices", err)
	}
	out := make([]*backoffice.Office, 0, len(offices))
	for _, o := range offices {
		out = append(out, toThriftOffice(o))
	}
	return out, nil
}

func (h *Handler) OnboardAgent(ctx context.Context, rc *common.RequestContext, req *backoffice.OnboardAgentRequest) (*backoffice.Agent, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	offices, err := h.store.Offices(ctx)
	if err != nil {
		return nil, h.internal(ctx, "onboard agent", err)
	}
	now := h.now()
	a, fieldErrs := domain.ValidateOnboarding(toOnboardInput(req), offices, now)
	if len(fieldErrs) > 0 {
		return nil, toValidationError("agent is invalid", fieldErrs)
	}
	a.ID = uuid.NewString()
	a.CreatedAt = now.UTC().Truncate(time.Microsecond)
	event := h.event(ctx, rc, now, "agent.onboard", a.ID, map[string]string{
		"name": a.Name, "email": a.Email, "office": a.Office.Name, "licenseState": a.License.State,
	})
	switch err := h.store.CreateAgent(ctx, a, event); {
	case errors.Is(err, store.ErrEmailTaken):
		return nil, fieldError("email", "An agent with this email is already onboarded.")
	case errors.Is(err, store.ErrLicenseTaken):
		return nil, fieldError("license.number", "This license number is already registered in this state.")
	case err != nil:
		return nil, h.internal(ctx, "onboard agent", err)
	}
	h.log.InfoContext(ctx, "agent onboarded", slog.String("agent_id", a.ID), slog.String("request_id", requestID(rc)))
	return toThriftAgent(a, now), nil
}

func (h *Handler) ListAgents(ctx context.Context, _ *common.RequestContext, filter *backoffice.AgentFilter, page *common.PageRequest) (*backoffice.AgentPage, error) {
	p, size := pageOf(page)
	f := store.Filter{}
	if filter != nil {
		if filter.Status != nil {
			status, ok := agentStatusOf(*filter.Status)
			if !ok {
				// No agent has a status this service does not know.
				return &backoffice.AgentPage{Items: []*backoffice.Agent{}, Page: &common.PageInfo{Page: count32(p), PageSize: count32(size)}}, nil
			}
			f.Status = status
		}
		if filter.Query != nil {
			f.Query = *filter.Query
		}
	}
	agents, total, err := h.store.ListAgents(ctx, f, p, size)
	if err != nil {
		return nil, h.internal(ctx, "list agents", err)
	}
	now := h.now()
	out := &backoffice.AgentPage{
		Items: make([]*backoffice.Agent, 0, len(agents)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, a := range agents {
		out.Items = append(out.Items, toThriftAgent(a, now))
	}
	return out, nil
}

func (h *Handler) GetAgent(ctx context.Context, _ *common.RequestContext, agentID string) (*backoffice.Agent, error) {
	return h.read(ctx, "get agent", func() (domain.Agent, error) { return h.store.GetAgent(ctx, agentID) })
}

func (h *Handler) FindAgentByEmail(ctx context.Context, _ *common.RequestContext, email string) (*backoffice.Agent, error) {
	return h.read(ctx, "find agent", func() (domain.Agent, error) { return h.store.FindAgentByEmail(ctx, email) })
}

func (h *Handler) VerifyLicense(ctx context.Context, rc *common.RequestContext, agentID string) (*backoffice.Agent, error) {
	now := h.now()
	return h.change(ctx, agentID, "verify license", func(a *domain.Agent) (*audit.Event, error) {
		if err := domain.Verify(a, userID(rc), now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "license.verify", a.ID, map[string]string{"licenseState": a.License.State, "licenseNumber": a.License.Number})
		return &e, nil
	})
}

func (h *Handler) RejectLicense(ctx context.Context, rc *common.RequestContext, agentID string, reason string) (*backoffice.Agent, error) {
	r, fieldErrs := domain.ValidateReason(reason)
	if len(fieldErrs) > 0 {
		return nil, toValidationError("reason is invalid", fieldErrs)
	}
	now := h.now()
	return h.change(ctx, agentID, "reject license", func(a *domain.Agent) (*audit.Event, error) {
		if err := domain.Reject(a, userID(rc), r, now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "license.reject", a.ID, map[string]string{"reason": r})
		return &e, nil
	})
}

func (h *Handler) UpdateLicense(ctx context.Context, rc *common.RequestContext, agentID string, license *backoffice.LicenseInput) (*backoffice.Agent, error) {
	now := h.now()
	l, fieldErrs := domain.ValidateLicense(toLicenseInput(license), now, "")
	if len(fieldErrs) > 0 {
		return nil, toValidationError("license is invalid", fieldErrs)
	}
	return h.change(ctx, agentID, "update license", func(a *domain.Agent) (*audit.Event, error) {
		if err := domain.Correct(a, l); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "license.update", a.ID, map[string]string{
			"licenseState": l.State, "licenseNumber": l.Number, "expiresOn": domain.FormatDate(l.ExpiresOn),
		})
		return &e, nil
	})
}

// read loads one agent and maps "not found".
func (h *Handler) read(ctx context.Context, op string, load func() (domain.Agent, error)) (*backoffice.Agent, error) {
	a, err := load()
	if errors.Is(err, store.ErrNotFound) {
		return nil, &common.NotFound{Message: "agent not found"}
	}
	if err != nil {
		return nil, h.internal(ctx, op, err)
	}
	return toThriftAgent(a, h.now()), nil
}

// change runs fn on the agent in the store and maps the outcome to the declared exceptions.
func (h *Handler) change(ctx context.Context, agentID, op string, fn func(*domain.Agent) (*audit.Event, error)) (*backoffice.Agent, error) {
	a, err := h.store.UpdateAgent(ctx, agentID, fn)
	switch {
	case errors.Is(err, store.ErrNotFound):
		return nil, &common.NotFound{Message: "agent " + agentID + " not found"}
	case errors.Is(err, domain.ErrNotPending):
		return nil, &common.Conflict{Message: "Only a pending license can be verified or rejected."}
	case errors.Is(err, domain.ErrNotRejected):
		return nil, &common.Conflict{Message: "Only a rejected license can be corrected."}
	case errors.Is(err, store.ErrLicenseTaken):
		return nil, toValidationError("license is invalid", []domain.FieldError{{Field: "number", Message: "This license number is already registered in this state."}})
	case err != nil:
		return nil, h.internal(ctx, op, err)
	}
	return toThriftAgent(a, h.now()), nil
}

// event describes a change to an agent for the audit trail.
func (h *Handler) event(ctx context.Context, rc *common.RequestContext, now time.Time, action, agentID string, details map[string]string) audit.Event {
	return audit.New(ctx, rc, now, audit.Event{Source: h.opts.Name, Action: action, ResourceType: "agent", ResourceID: agentID, Details: details})
}

// internal logs the cause and returns an error Thrift reports as an application exception,
// without leaking internals to the caller.
func (h *Handler) internal(ctx context.Context, op string, err error) error {
	h.log.ErrorContext(ctx, op+" failed", slog.String("error", err.Error()))
	return errors.New(op + " failed")
}

func requestID(rc *common.RequestContext) string {
	if rc == nil {
		return ""
	}
	return rc.RequestId
}

func userID(rc *common.RequestContext) string {
	if rc == nil {
		return ""
	}
	return rc.UserId
}
