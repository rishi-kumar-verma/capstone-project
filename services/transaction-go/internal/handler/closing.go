package handler

import (
	"context"
	"errors"
	"sync"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/compliance"
	"brokerflow/contracts/gen/partner"
	"brokerflow/contracts/gen/property"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability"
	"brokerflow/transaction-go/internal/domain"
	"brokerflow/transaction-go/internal/store"
)

// Closing is what closing a sale asks of the other services (ADR-013). Each method answers common.Unavailable
// when its service does not answer (ADR-010).
type Closing interface {
	// DocumentsApproved reports whether compliance-node has the transaction's file approved.
	DocumentsApproved(ctx context.Context, rc *common.RequestContext, transactionID string) (bool, error)
	// Tasks returns the open tasks' names, oldest first, and how many tasks there are in all.
	Tasks(ctx context.Context, rc *common.RequestContext, transactionID string) (open []string, total int, err error)
	// MarkSold marks the offer's listing sold. It is safe to repeat, and may answer common.NotFound or common.Conflict.
	MarkSold(ctx context.Context, rc *common.RequestContext, offerID string) error
}

// ThriftClosing calls compliance-node, partner-python and property-go over Thrift, forwarding the caller's RequestContext.
type ThriftClosing struct {
	Compliance, Partner, Property *observability.ThriftCaller
}

func (c ThriftClosing) DocumentsApproved(ctx context.Context, rc *common.RequestContext, transactionID string) (bool, error) {
	trans, err := c.Compliance.Transport(ctx)
	if err != nil {
		return false, observability.DependencyError("compliance-node", err)
	}
	defer func() { _ = trans.Close() }()
	file, err := compliance.NewComplianceServiceClientFactory(trans, observability.BinaryProtocol).GetComplianceFile(ctx, rc, transactionID)
	var notFound *common.NotFound
	if errors.As(err, &notFound) {
		return false, nil
	}
	if err != nil {
		return false, observability.DependencyError("compliance-node", err)
	}
	return file.State != nil && *file.State == compliance.FileState_APPROVED, nil
}

func (c ThriftClosing) Tasks(ctx context.Context, rc *common.RequestContext, transactionID string) ([]string, int, error) {
	trans, err := c.Partner.Transport(ctx)
	if err != nil {
		return nil, 0, observability.DependencyError("partner-python", err)
	}
	defer func() { _ = trans.Close() }()
	tasks, err := partner.NewPartnerServiceClientFactory(trans, observability.BinaryProtocol).ListTasks(ctx, rc, transactionID)
	if err != nil {
		return nil, 0, observability.DependencyError("partner-python", err)
	}
	open := []string{}
	for _, t := range tasks {
		if t.Status != partner.TaskStatus_DONE {
			open = append(open, t.Title+" ("+t.Company+")")
		}
	}
	return open, len(tasks), nil
}

func (c ThriftClosing) MarkSold(ctx context.Context, rc *common.RequestContext, offerID string) error {
	trans, err := c.Property.Transport(ctx)
	if err != nil {
		return observability.DependencyError("property-go", err)
	}
	defer func() { _ = trans.Close() }()
	if _, err := property.NewPropertyServiceClientFactory(trans, observability.BinaryProtocol).MarkSold(ctx, rc, offerID); err != nil {
		return observability.DependencyError("property-go", err)
	}
	return nil
}

func (h *Handler) GetClosingReadiness(ctx context.Context, rc *common.RequestContext, transactionID string) (*transaction.ClosingReadiness, error) {
	d, err := h.store.GetTransaction(ctx, scopeOf(rc), transactionID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, &common.NotFound{Message: "transaction " + transactionID + " not found"}
	}
	if err != nil {
		return nil, h.internal(ctx, "get transaction", err)
	}
	r, err := h.readiness(ctx, rc, d)
	if err != nil {
		return nil, err
	}
	return &transaction.ClosingReadiness{
		Ready:             r.Ready(),
		OpenMilestones:    r.OpenMilestones,
		DocumentsApproved: r.DocumentsApproved,
		OpenTasks:         r.OpenTasks,
		TotalTasks:        count32(r.TotalTasks),
	}, nil
}

// readiness reads the documents and the tasks at the same time. When one fails the other is stopped, the failure
// is answered, and no read is left running after it returns.
func (h *Handler) readiness(ctx context.Context, rc *common.RequestContext, d domain.Transaction) (domain.Readiness, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		wg    sync.WaitGroup
		once  sync.Once
		first error
		r     = domain.Readiness{OpenMilestones: domain.OpenMilestones(d)}
	)
	fail := func(err error) {
		once.Do(func() {
			first = err
			cancel()
		})
	}
	// The transaction's own id, as stored: partner-python compares ids as text, so a spelling the caller typed may not match.
	wg.Go(func() {
		approved, err := h.closing.DocumentsApproved(ctx, rc, d.ID)
		if err != nil {
			fail(err)
			return
		}
		r.DocumentsApproved = approved
	})
	wg.Go(func() {
		open, total, err := h.closing.Tasks(ctx, rc, d.ID)
		if err != nil {
			fail(err)
			return
		}
		r.OpenTasks, r.TotalTasks = open, total
	})
	wg.Wait()
	if first != nil {
		return domain.Readiness{}, h.dependencyFailure(ctx, "read closing readiness", first)
	}
	return r, nil
}

// beforeClosing runs what completing the Closing milestone needs from other services, before anything is saved:
// documents and tasks ready, then the listing marked sold. Any other completion needs nothing. checked says whether
// the checks ran: the caller must not let a close through that they did not cover.
func (h *Handler) beforeClosing(ctx context.Context, rc *common.RequestContext, d domain.Transaction, milestoneID string) (checked bool, err error) {
	if !closesSale(d, milestoneID) {
		return false, nil
	}
	r, err := h.readiness(ctx, rc, d)
	if err != nil {
		return true, err
	}
	if refusal := r.Refusal(); refusal != "" {
		return true, &common.Conflict{Message: refusal}
	}
	if d.OfferID == "" {
		return true, nil
	}
	err = h.closing.MarkSold(ctx, rc, d.OfferID)
	var notFound *common.NotFound
	var conflict *common.Conflict
	switch {
	case errors.As(err, &notFound):
		return true, &common.Conflict{Message: "The listing can't be marked sold: " + notFound.Message}
	case errors.As(err, &conflict):
		return true, &common.Conflict{Message: "The listing can't be marked sold: " + conflict.Message}
	case err != nil:
		return true, h.dependencyFailure(ctx, "mark listing sold", err)
	}
	return true, nil
}

// closesSale reports whether completing the milestone would close an active sale whose other milestones are done.
// Anything else, from an unknown milestone to a repeat, is left to the domain and calls nobody.
func closesSale(d domain.Transaction, milestoneID string) bool {
	if d.Status != domain.Active || len(domain.OpenMilestones(d)) > 0 {
		return false
	}
	for _, m := range d.Milestones {
		if m.ID == milestoneID {
			return m.Type == domain.Closing && m.Status != domain.Done
		}
	}
	return false
}

// dependencyFailure passes on common.Unavailable and hides anything else. Through ThriftClosing anything else is a
// declared exception the call does not expect: a caller that gave up, like any transport failure, is Unavailable.
func (h *Handler) dependencyFailure(ctx context.Context, op string, err error) error {
	var unavailable *common.Unavailable
	if errors.As(err, &unavailable) {
		return err
	}
	return h.internal(ctx, op, err)
}
