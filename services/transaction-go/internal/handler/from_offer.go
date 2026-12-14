package handler

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
	"brokerflow/transaction-go/internal/store"
)

// maxOfferIDs bounds one transactionsForOffers call: the Ready to open list holds at most 100 offers.
const maxOfferIDs = 100

// CreateTransactionFromOffer opens the transaction for an accepted offer (demo step 7). The offer is read from
// property-go at that moment, under the caller's scope; one transaction is kept per offer.
func (h *Handler) CreateTransactionFromOffer(ctx context.Context, rc *common.RequestContext, req *transaction.CreateFromOfferRequest) (*transaction.OpenedTransaction, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	if uuid.Validate(req.OfferId) != nil {
		return nil, &common.NotFound{Message: "offer not found"}
	}
	now := h.now().UTC()
	existing, err := h.store.TransactionForOffer(ctx, req.OfferId)
	switch {
	case err == nil:
		return opened(existing, false, scopeOf(rc), now)
	case !errors.Is(err, store.ErrNotFound):
		return nil, h.internal(ctx, "open transaction", err)
	}

	offer, err := h.offers.Get(ctx, rc, req.OfferId)
	if err != nil {
		return nil, h.dependency(ctx, err)
	}
	if offer.GetOffer().GetStatus() != property.OfferStatus_ACCEPTED {
		return nil, &common.Conflict{Message: "Only an accepted offer can become a transaction."}
	}
	nd, fieldErrs := domain.ValidateNewTransaction(offerInput(offer, string(req.ClosingDate)))
	if len(fieldErrs) > 0 {
		return nil, toValidationError(fieldErrs)
	}

	d := newTransaction(rc, nd, now)
	d.OfferID = req.OfferId
	event := audit.New(ctx, rc, now, audit.Event{
		Source: h.opts.Name, Action: "transaction.create", ResourceType: "transaction", ResourceID: d.ID,
		Details: map[string]string{"address": d.PropertyAddress, "office": d.Office, "offerId": d.OfferID},
	})
	created, existed, err := h.store.CreateTransaction(ctx, d, requestID(rc), event)
	if err != nil {
		return nil, h.internal(ctx, "open transaction", err)
	}
	if existed && created.OfferID != d.OfferID {
		// The idempotency key belongs to another transaction.
		return nil, &common.Conflict{Message: "request id already used"}
	}
	if !existed {
		h.log.InfoContext(ctx, "transaction opened from offer", slog.String("transaction_id", created.ID),
			slog.String("offer_id", d.OfferID), slog.String("request_id", requestID(rc)))
	}
	return opened(created, !existed, scopeOf(rc), now)
}

// TransactionsForOffers maps each given offer that has a transaction to it. Ids that are not canonical UUIDs
// are skipped, and at most 100 are read.
func (h *Handler) TransactionsForOffers(ctx context.Context, _ *common.RequestContext, offerIds []string) (map[string]string, error) {
	ids := make([]string, 0, min(len(offerIds), maxOfferIDs))
	for _, id := range offerIds {
		if len(ids) == maxOfferIDs {
			break
		}
		if u, err := uuid.Parse(id); err == nil && u.String() == id {
			ids = append(ids, id)
		}
	}
	found, err := h.store.TransactionsForOffers(ctx, ids)
	if err != nil {
		return nil, h.internal(ctx, "transactions for offers", err)
	}
	return found, nil
}

// opened answers with the transaction, unless the caller may not read it.
func opened(d domain.Transaction, created bool, scope store.Scope, now time.Time) (*transaction.OpenedTransaction, error) {
	if !scope.Allows(d) {
		return nil, &common.Conflict{Message: "This offer already has a transaction."}
	}
	return &transaction.OpenedTransaction{Transaction: toThriftTransaction(d, now), Created: created}, nil
}

// offerInput copies an accepted offer's facts into a create request: the one-line address, the listing agent's
// office, the acceptance date (UTC) and three parties (buyer, seller, listing agent).
func offerInput(ow *property.OfferWithListing, closingDate string) domain.NewTransactionInput {
	l, o := ow.GetListing(), ow.GetOffer()
	p := l.GetProperty()
	accepted := ""
	if at, err := time.Parse(time.RFC3339, o.GetDecidedAt()); err == nil {
		accepted = domain.FormatDate(at)
	}
	return domain.NewTransactionInput{
		PropertyAddress: fmt.Sprintf("%s, %s, %s %s", p.GetAddress(), p.GetCity(), p.GetState(), p.GetPostalCode()),
		Office:          l.GetAgent().GetOffice(),
		AcceptedDate:    accepted,
		ClosingDate:     closingDate,
		Parties: []domain.Party{
			{Role: domain.Buyer, Name: o.GetBuyer().GetName(), Email: o.GetBuyer().GetEmail()},
			{Role: domain.Seller, Name: l.GetSeller().GetName(), Email: l.GetSeller().GetEmail()},
			{Role: domain.ListingAgent, Name: l.GetAgent().GetName(), Email: l.GetAgent().GetEmail()},
		},
	}
}

// dependency passes on property-go's declared answers; the adapter turns every other failure into Unavailable.
func (h *Handler) dependency(ctx context.Context, err error) error {
	var notFound *common.NotFound
	var unavailable *common.Unavailable
	switch {
	case errors.As(err, &notFound):
		return &common.NotFound{Message: "offer not found"}
	case errors.As(err, &unavailable):
		h.log.WarnContext(ctx, "dependency unavailable", slog.String("dependency", unavailable.Dependency))
		return unavailable
	}
	return h.internal(ctx, "read offer", err)
}
