// Package handler implements the generated TransactionService Thrift interface on top of the domain and store.
package handler

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
	"brokerflow/transaction-go/internal/store"
)

const maxPageSize = 100

// errChangedMeanwhile is what the locked update answers when a close was not checked and now needs checking.
var errChangedMeanwhile = errors.New("transaction changed while it was being closed")

// Handler serves TransactionService.
type Handler struct {
	store   store.Store
	offers  Offers
	closing Closing
	opts    *observability.Options
	now     func() time.Time
	log     *slog.Logger
}

var _ transaction.TransactionService = (*Handler)(nil)

// New builds a handler. opts is read at call time so Health reflects the final Options.
func New(s store.Store, offers Offers, closing Closing, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Handler{store: s, offers: offers, closing: closing, opts: opts, now: now, log: log}
}

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}

func (h *Handler) CreateTransaction(ctx context.Context, rc *common.RequestContext, req *transaction.CreateTransactionRequest) (*transaction.Transaction, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	input, err := toNewTransactionInput(req)
	if err != nil {
		return nil, err
	}
	nd, fieldErrs := domain.ValidateNewTransaction(input)
	if len(fieldErrs) > 0 {
		return nil, toValidationError(fieldErrs)
	}

	now := h.now().UTC()
	d := newTransaction(rc, nd, now)

	event := audit.New(ctx, rc, now, audit.Event{
		Source: h.opts.Name, Action: "transaction.create", ResourceType: "transaction", ResourceID: d.ID,
		Details: map[string]string{"address": d.PropertyAddress, "office": d.Office},
	})
	created, existed, err := h.store.CreateTransaction(ctx, d, requestID(rc), event)
	if err != nil {
		return nil, h.internal(ctx, "create transaction", err)
	}
	if existed && !scopeOf(rc).Allows(created) {
		// The idempotency key belongs to a transaction this caller may not read: never hand it back.
		return nil, &common.Conflict{Message: "request id already used"}
	}
	if !existed {
		h.log.InfoContext(ctx, "transaction created", slog.String("transaction_id", created.ID),
			slog.String("request_id", requestID(rc)), slog.String("correlation_id", rc.GetCorrelationId()))
	}
	return toThriftTransaction(created, now), nil
}

func (h *Handler) GetTransaction(ctx context.Context, rc *common.RequestContext, transactionID string) (*transaction.Transaction, error) {
	d, err := h.store.GetTransaction(ctx, scopeOf(rc), transactionID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, &common.NotFound{Message: "transaction " + transactionID + " not found"}
	}
	if err != nil {
		return nil, h.internal(ctx, "get transaction", err)
	}
	return toThriftTransaction(d, h.now()), nil
}

func (h *Handler) ListTransactions(ctx context.Context, rc *common.RequestContext, filter *transaction.TransactionFilter, page *common.PageRequest) (*transaction.TransactionPage, error) {
	f := store.Filter{}
	if filter != nil {
		if filter.Status != nil {
			f.Status = domain.TransactionStatus(enumCode(int64(*filter.Status)))
			if !f.Status.Valid() {
				// No transaction has an unknown status (and 65537 must not wrap to Active).
				return &transaction.TransactionPage{Items: []*transaction.Transaction{}, Page: &common.PageInfo{Page: 1, PageSize: 0, Total: 0}}, nil
			}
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

	items, total, err := h.store.ListTransactions(ctx, scopeOf(rc), f, p, size)
	if err != nil {
		return nil, h.internal(ctx, "list transactions", err)
	}
	now := h.now()
	out := &transaction.TransactionPage{
		Items: make([]*transaction.Transaction, 0, len(items)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, d := range items {
		out.Items = append(out.Items, toThriftTransaction(d, now))
	}
	return out, nil
}

func (h *Handler) CompleteMilestone(ctx context.Context, rc *common.RequestContext, req *transaction.CompleteMilestoneRequest) (*transaction.Transaction, error) {
	scope := scopeOf(rc)
	if req == nil || scope.Own {
		// Completing milestones needs milestone:complete, which no role holds at "own" scope.
		return nil, &common.NotFound{Message: "milestone not found"}
	}
	evidence := ""
	if req.Evidence != nil {
		evidence = *req.Evidence
	}
	// Closing is the one milestone that needs other services. They are asked, and the listing marked sold, before the
	// database transaction opens: a sale a user can retry stays open if any of it fails. A task assigned after this
	// check but before the commit is accepted.
	loaded, err := h.store.GetTransaction(ctx, scope, req.TransactionId)
	if errors.Is(err, store.ErrNotFound) {
		return nil, &common.NotFound{Message: "transaction " + req.TransactionId + " not found"}
	}
	if err != nil {
		return nil, h.internal(ctx, "complete milestone", err)
	}
	checked, err := h.beforeClosing(ctx, rc, loaded, req.MilestoneId)
	if err != nil {
		return nil, err
	}
	now := h.now()
	updated, err := h.store.UpdateTransaction(ctx, scope, req.TransactionId, func(d *domain.Transaction) (*audit.Event, error) {
		// The load above was not locked. If it showed another milestone open, no checks ran, and the last one may
		// have been completed since: Closing must not go through unchecked.
		if !checked && closesSale(*d, req.MilestoneId) {
			return nil, errChangedMeanwhile
		}
		changed, err := domain.CompleteMilestone(d, req.MilestoneId, userID(rc), evidence, now)
		if err != nil || !changed {
			return nil, err
		}
		event := audit.New(ctx, rc, now, audit.Event{
			Source: h.opts.Name, Action: "milestone.complete", ResourceType: "transaction", ResourceID: d.ID,
			Details: milestoneDetails(d, req.MilestoneId),
		})
		return &event, nil
	})
	switch {
	case errors.Is(err, store.ErrNotFound):
		return nil, &common.NotFound{Message: "transaction " + req.TransactionId + " not found"}
	case errors.Is(err, domain.ErrMilestoneNotFound):
		return nil, &common.NotFound{Message: "milestone " + req.MilestoneId + " not found"}
	case errors.Is(err, errChangedMeanwhile):
		return nil, &common.Conflict{Message: "The transaction changed while it was being closed. Try again."}
	case errors.Is(err, domain.ErrDependenciesOpen), errors.Is(err, domain.ErrTransactionNotActive):
		return nil, &common.Conflict{Message: err.Error()}
	case err != nil:
		return nil, h.internal(ctx, "complete milestone", err)
	}
	return toThriftTransaction(updated, now), nil
}

func (h *Handler) GetStats(ctx context.Context, rc *common.RequestContext) (*transaction.TransactionStats, error) {
	stats, err := h.store.Stats(ctx, scopeOf(rc), h.now())
	if err != nil {
		return nil, h.internal(ctx, "get stats", err)
	}
	out := &transaction.TransactionStats{
		ByStatus:           make(map[transaction.TransactionStatus]int32, len(stats.ByStatus)),
		MilestonesByHealth: make(map[transaction.MilestoneHealth]int32, len(stats.ByHealth)),
	}
	for status, n := range stats.ByStatus {
		out.ByStatus[transaction.TransactionStatus(status)] = count32(n)
	}
	for health, n := range stats.ByHealth {
		out.MilestonesByHealth[transaction.MilestoneHealth(health)] = count32(n)
	}
	return out, nil
}

// scopeOf reads the caller's resource scope from the request context. The gateway sets it from the
// permission matrix. Absent or "all" is unrestricted; any other value fails closed to "own".
func scopeOf(rc *common.RequestContext) store.Scope {
	if rc == nil {
		return store.All
	}
	switch rc.GetScope() {
	case "", "all":
		return store.All
	default:
		return store.Scope{Own: true, Email: rc.GetEmail()}
	}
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

// milestoneDetails names a completed milestone and its evidence for the audit trail.
func milestoneDetails(d *domain.Transaction, milestoneID string) map[string]string {
	details := map[string]string{"milestoneId": milestoneID}
	for _, m := range d.Milestones {
		if m.ID == milestoneID {
			details["milestone"] = m.Title
			if m.Evidence != "" {
				details["evidence"] = m.Evidence
			}
		}
	}
	return details
}

func userID(rc *common.RequestContext) string {
	if rc == nil {
		return ""
	}
	return rc.UserId
}

// newTransaction builds an Active transaction with the standard milestones from a validated request.
func newTransaction(rc *common.RequestContext, nd domain.NewTransaction, now time.Time) domain.Transaction {
	d := domain.Transaction{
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
	return d
}
