// Package handler implements the generated DealService Thrift interface on top of the domain and store.
package handler

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/deal"
	"brokerflow/platform/observability"
	"brokerflow/transaction-go/internal/domain"
	"brokerflow/transaction-go/internal/store"
)

const maxPageSize = 100

// Handler serves DealService.
type Handler struct {
	store store.Store
	opts  *observability.Options
	now   func() time.Time
	log   *slog.Logger
}

var _ deal.DealService = (*Handler)(nil)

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

func (h *Handler) CreateDeal(ctx context.Context, rc *common.RequestContext, req *deal.CreateDealRequest) (*deal.Deal, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	input, err := toNewDealInput(req)
	if err != nil {
		return nil, err
	}
	nd, fieldErrs := domain.ValidateNewDeal(input)
	if len(fieldErrs) > 0 {
		return nil, toValidationError(fieldErrs)
	}

	now := h.now().UTC()
	d := domain.Deal{
		ID:              uuid.NewString(),
		PropertyAddress: nd.PropertyAddress,
		Office:          nd.Office,
		CoordinatorID:   userID(rc),
		Accepted:        nd.Accepted,
		Closing:         nd.Closing,
		Status:          domain.Active,
		Parties:         nd.Parties,
		CreatedAt:       now.Truncate(time.Microsecond),
	}
	for _, spec := range domain.BuildMilestones(nd.Accepted, nd.Closing) {
		d.Milestones = append(d.Milestones, domain.Milestone{
			ID: uuid.NewString(), Type: spec.Type, Title: spec.Title, Due: spec.Due,
			OwnerRole: spec.OwnerRole, Status: domain.Pending, DependsOn: spec.DependsOn,
		})
	}

	created, existed, err := h.store.CreateDeal(ctx, d, requestID(rc))
	if err != nil {
		return nil, h.internal(ctx, "create deal", err)
	}
	if !existed {
		h.log.InfoContext(ctx, "deal created", slog.String("deal_id", created.ID), slog.String("request_id", requestID(rc)))
	}
	return toThriftDeal(created, now), nil
}

func (h *Handler) GetDeal(ctx context.Context, _ *common.RequestContext, dealID string) (*deal.Deal, error) {
	d, err := h.store.GetDeal(ctx, dealID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, &common.NotFound{Message: "deal " + dealID + " not found"}
	}
	if err != nil {
		return nil, h.internal(ctx, "get deal", err)
	}
	return toThriftDeal(d, h.now()), nil
}

func (h *Handler) ListDeals(ctx context.Context, _ *common.RequestContext, filter *deal.DealFilter, page *common.PageRequest) (*deal.DealPage, error) {
	f := store.Filter{}
	if filter != nil {
		if filter.Status != nil {
			f.Status = domain.DealStatus(*filter.Status)
		}
		if filter.Query != nil {
			f.Query = *filter.Query
		}
	}
	p, size := 1, 20
	if page != nil {
		p, size = int(page.Page), int(page.PageSize)
	}
	p = max(p, 1)
	size = min(max(size, 1), maxPageSize)

	items, total, err := h.store.ListDeals(ctx, f, p, size)
	if err != nil {
		return nil, h.internal(ctx, "list deals", err)
	}
	now := h.now()
	out := &deal.DealPage{
		Items: make([]*deal.Deal, 0, len(items)),
		Page:  &common.PageInfo{Page: int32(p), PageSize: int32(size), Total: int32(total)},
	}
	for _, d := range items {
		out.Items = append(out.Items, toThriftDeal(d, now))
	}
	return out, nil
}

func (h *Handler) CompleteMilestone(ctx context.Context, rc *common.RequestContext, req *deal.CompleteMilestoneRequest) (*deal.Deal, error) {
	if req == nil {
		return nil, &common.NotFound{Message: "milestone not found"}
	}
	evidence := ""
	if req.Evidence != nil {
		evidence = *req.Evidence
	}
	now := h.now()
	updated, err := h.store.UpdateDeal(ctx, req.DealId, func(d *domain.Deal) (bool, error) {
		return domain.CompleteMilestone(d, req.MilestoneId, userID(rc), evidence, now)
	})
	switch {
	case errors.Is(err, store.ErrNotFound):
		return nil, &common.NotFound{Message: "deal " + req.DealId + " not found"}
	case errors.Is(err, domain.ErrMilestoneNotFound):
		return nil, &common.NotFound{Message: "milestone " + req.MilestoneId + " not found"}
	case errors.Is(err, domain.ErrDependenciesOpen), errors.Is(err, domain.ErrDealNotActive):
		return nil, &common.Conflict{Message: err.Error()}
	case err != nil:
		return nil, h.internal(ctx, "complete milestone", err)
	}
	return toThriftDeal(updated, now), nil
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
