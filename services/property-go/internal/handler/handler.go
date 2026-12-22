// Package handler implements the generated PropertyService Thrift interface on top of the domain and store.
package handler

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
	"brokerflow/property-go/internal/store"
)

// Handler serves PropertyService.
type Handler struct {
	store  store.Store
	agents Agents
	opts   *observability.Options
	now    func() time.Time
	log    *slog.Logger
}

var _ property.PropertyService = (*Handler)(nil)

// New builds a handler. opts is read at call time so Health reflects the final Options.
func New(s store.Store, agents Agents, opts *observability.Options, now func() time.Time, log *slog.Logger) *Handler {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Handler{store: s, agents: agents, opts: opts, now: now, log: log}
}

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}

func (h *Handler) RegisterProperty(ctx context.Context, rc *common.RequestContext, req *property.RegisterPropertyRequest) (*property.Listing, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	l, fieldErrs := domain.ValidateRegistration(toRegisterInput(req))
	email := strings.ToLower(strings.TrimSpace(req.AgentEmail))
	if scope := scopeOf(rc); scope.Own && email != strings.ToLower(strings.TrimSpace(scope.Email)) {
		fieldErrs = append(fieldErrs, domain.FieldError{Field: "agentEmail", Message: "You can only list your own properties."})
	}
	if len(fieldErrs) > 0 {
		return nil, toValidationError("listing is invalid", fieldErrs)
	}
	agent, err := h.agents.FindByEmail(ctx, rc, email)
	var notFound *common.NotFound
	switch {
	case errors.As(err, &notFound):
		return nil, toValidationError("listing is invalid", []domain.FieldError{{Field: "agentEmail", Message: "No onboarded agent has this email."}})
	case err != nil:
		return nil, h.dependency(ctx, err)
	}

	now := h.now()
	l.ID, l.Property.ID = uuid.NewString(), uuid.NewString()
	l.Agent = domain.ListingAgent{ID: agent.GetID(), Name: agent.GetName(), Email: agent.GetEmail(), Office: agent.GetOffice().GetName()}
	l.CreatedAt = now.UTC().Truncate(time.Microsecond)
	event := h.event(ctx, rc, now, "listing.register", l.ID, map[string]string{
		"address": l.Property.OneLine(), "agent": l.Agent.Email, "listPrice": domain.FormatDollars(l.ListPriceCents),
	})
	if err := h.store.CreateListing(ctx, l, event); err != nil {
		return nil, h.internal(ctx, "register property", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) ListListings(ctx context.Context, rc *common.RequestContext, filter *property.ListingFilter, page *common.PageRequest) (*property.ListingPage, error) {
	p, size := pageOf(page)
	f := store.Filter{}
	if filter != nil {
		if filter.Status != nil {
			status, ok := listingStatusOf(*filter.Status)
			if !ok {
				// No listing has a status this service does not know.
				return &property.ListingPage{Items: []*property.Listing{}, Page: &common.PageInfo{Page: count32(p), PageSize: count32(size)}}, nil
			}
			f.Status = status
		}
		if filter.Query != nil {
			f.Query = *filter.Query
		}
	}
	listings, total, err := h.store.ListListings(ctx, scopeOf(rc), f, p, size)
	if err != nil {
		return nil, h.internal(ctx, "list listings", err)
	}
	out := &property.ListingPage{
		Items: make([]*property.Listing, 0, len(listings)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, l := range listings {
		out.Items = append(out.Items, toThriftListing(l))
	}
	return out, nil
}

func (h *Handler) GetListing(ctx context.Context, rc *common.RequestContext, listingID string) (*property.Listing, error) {
	l, err := h.store.GetListing(ctx, scopeOf(rc), listingID)
	if err != nil {
		return nil, h.fail(ctx, "get listing", "listing", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) PublishListing(ctx context.Context, rc *common.RequestContext, listingID string) (*property.Listing, error) {
	scope := scopeOf(rc)
	current, err := h.store.GetListing(ctx, scope, listingID)
	if err != nil {
		return nil, h.fail(ctx, "publish listing", "listing", err)
	}
	if current.Status != domain.Draft {
		return nil, h.fail(ctx, "publish listing", "listing", domain.ErrNotDraft)
	}
	// Asked outside the database transaction: a slow backoffice-go never holds the listing's lock.
	agent, err := h.agents.FindByEmail(ctx, rc, current.Agent.Email)
	var notFound *common.NotFound
	switch {
	case errors.As(err, &notFound):
		return nil, &common.Conflict{Message: current.Agent.Name + " is no longer an onboarded agent."}
	case err != nil:
		return nil, h.dependency(ctx, err)
	}
	now := h.now()
	if refusal := domain.PublishRefusal(snapshotOf(agent), now); refusal != "" {
		return nil, &common.Conflict{Message: refusal + "."}
	}
	l, err := h.store.UpdateListing(ctx, scope, listingID, func(l *domain.Listing) (*audit.Event, error) {
		if err := domain.Publish(l, now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "listing.publish", l.ID, map[string]string{"address": l.Property.OneLine()})
		return &e, nil
	})
	if err != nil {
		return nil, h.fail(ctx, "publish listing", "listing", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) RecordOffer(ctx context.Context, rc *common.RequestContext, req *property.RecordOfferRequest) (*property.Listing, error) {
	if req == nil {
		return nil, &common.ValidationError{Message: "request is required"}
	}
	o, fieldErrs := domain.ValidateOffer(toOfferInput(req))
	if len(fieldErrs) > 0 {
		return nil, toValidationError("offer is invalid", fieldErrs)
	}
	now := h.now()
	o.ID, o.ListingID, o.ReceivedAt = uuid.NewString(), req.ListingId, now.UTC().Truncate(time.Microsecond)
	l, err := h.store.UpdateListing(ctx, scopeOf(rc), req.ListingId, func(l *domain.Listing) (*audit.Event, error) {
		if err := domain.RecordOffer(l, o); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "offer.record", l.ID, map[string]string{
			"offerId": o.ID, "buyer": o.Buyer.Name, "amount": domain.FormatDollars(o.AmountCents),
		})
		return &e, nil
	})
	if err != nil {
		return nil, h.fail(ctx, "record offer", "listing", err)
	}
	return toThriftListing(l), nil
}

func (h *Handler) AcceptOffer(ctx context.Context, rc *common.RequestContext, offerID string) (*property.Listing, error) {
	now := h.now()
	return h.decide(ctx, rc, offerID, "accept offer", func(l *domain.Listing) (*audit.Event, error) {
		rejected, err := domain.Accept(l, offerID, now)
		if err != nil {
			return nil, err
		}
		o, _ := l.Offer(offerID)
		e := h.event(ctx, rc, now, "offer.accept", l.ID, map[string]string{
			"offerId": offerID, "buyer": o.Buyer.Name, "amount": domain.FormatDollars(o.AmountCents),
			"rejectedOffers": strconv.Itoa(rejected),
		})
		return &e, nil
	})
}

func (h *Handler) MarkSold(ctx context.Context, rc *common.RequestContext, offerID string) (*property.Listing, error) {
	now := h.now()
	return h.decide(ctx, rc, offerID, "mark sold", func(l *domain.Listing) (*audit.Event, error) {
		changed, err := domain.Sell(l, offerID)
		if err != nil || !changed {
			// Nothing to record when the sale was already marked.
			return nil, err
		}
		o, _ := l.Offer(offerID)
		e := h.event(ctx, rc, now, "listing.sell", l.ID, map[string]string{
			"address": l.Property.OneLine(), "offerId": offerID, "buyer": o.Buyer.Name, "amount": domain.FormatDollars(o.AmountCents),
		})
		return &e, nil
	})
}

func (h *Handler) RejectOffer(ctx context.Context, rc *common.RequestContext, offerID string, reason string) (*property.Listing, error) {
	r, fieldErrs := domain.ValidateReason(reason)
	if len(fieldErrs) > 0 {
		return nil, toValidationError("reason is invalid", fieldErrs)
	}
	now := h.now()
	return h.decide(ctx, rc, offerID, "reject offer", func(l *domain.Listing) (*audit.Event, error) {
		if err := domain.Reject(l, offerID, r, now); err != nil {
			return nil, err
		}
		e := h.event(ctx, rc, now, "offer.reject", l.ID, map[string]string{"offerId": offerID, "reason": r})
		return &e, nil
	})
}

func (h *Handler) ListAcceptedOffers(ctx context.Context, rc *common.RequestContext, page *common.PageRequest) (*property.OfferPage, error) {
	p, size := pageOf(page)
	items, total, err := h.store.AcceptedOffers(ctx, scopeOf(rc), p, size)
	if err != nil {
		return nil, h.internal(ctx, "list accepted offers", err)
	}
	out := &property.OfferPage{
		Items: make([]*property.OfferWithListing, 0, len(items)),
		Page:  &common.PageInfo{Page: count32(p), PageSize: count32(size), Total: count32(total)},
	}
	for _, item := range items {
		out.Items = append(out.Items, toThriftOfferWithListing(item))
	}
	return out, nil
}

func (h *Handler) GetOffer(ctx context.Context, rc *common.RequestContext, offerID string) (*property.OfferWithListing, error) {
	listingID, err := h.store.ListingOfOffer(ctx, offerID)
	if err != nil {
		return nil, h.fail(ctx, "get offer", "offer", err)
	}
	l, err := h.store.GetListing(ctx, scopeOf(rc), listingID)
	if err != nil {
		return nil, h.fail(ctx, "get offer", "offer", err)
	}
	o, _ := l.Offer(offerID)
	l.Offers = nil
	return toThriftOfferWithListing(domain.OfferWithListing{Offer: o, Listing: l}), nil
}

// decide changes the listing an offer was made on.
func (h *Handler) decide(ctx context.Context, rc *common.RequestContext, offerID, op string, fn func(*domain.Listing) (*audit.Event, error)) (*property.Listing, error) {
	listingID, err := h.store.ListingOfOffer(ctx, offerID)
	if err != nil {
		return nil, h.fail(ctx, op, "offer", err)
	}
	l, err := h.store.UpdateListing(ctx, scopeOf(rc), listingID, fn)
	if err != nil {
		return nil, h.fail(ctx, op, "offer", err)
	}
	return toThriftListing(l), nil
}

// fail maps a store or domain error to the declared exceptions; what names the missing record.
func (h *Handler) fail(ctx context.Context, op, what string, err error) error {
	switch {
	case errors.Is(err, store.ErrNotFound), errors.Is(err, domain.ErrOfferNotFound):
		return &common.NotFound{Message: what + " not found"}
	case errors.Is(err, domain.ErrNotDraft):
		return &common.Conflict{Message: "Only a draft listing can be published."}
	case errors.Is(err, domain.ErrNotActive):
		return &common.Conflict{Message: "This listing is not active."}
	case errors.Is(err, domain.ErrOfferDecided):
		return &common.Conflict{Message: "This offer has already been decided."}
	case errors.Is(err, domain.ErrNotUnderContract):
		return &common.Conflict{Message: "Only a listing under contract can be sold."}
	}
	return h.internal(ctx, op, err)
}

// dependency passes on backoffice-go's Unavailable (the adapter turns every other failure into one).
func (h *Handler) dependency(ctx context.Context, err error) error {
	var unavailable *common.Unavailable
	if errors.As(err, &unavailable) {
		h.log.WarnContext(ctx, "dependency unavailable", slog.String("dependency", unavailable.Dependency))
		return unavailable
	}
	return h.internal(ctx, "call backoffice-go", err)
}

// event describes a change to a listing for the audit trail. Offers are recorded against their listing,
// so the listing's history shows every offer.
func (h *Handler) event(ctx context.Context, rc *common.RequestContext, now time.Time, action, listingID string, details map[string]string) audit.Event {
	return audit.New(ctx, rc, now, audit.Event{Source: h.opts.Name, Action: action, ResourceType: "listing", ResourceID: listingID, Details: details})
}

// internal logs the cause and returns an error Thrift reports as an application exception,
// without leaking internals to the caller.
func (h *Handler) internal(ctx context.Context, op string, err error) error {
	h.log.ErrorContext(ctx, op+" failed", slog.String("error", err.Error()))
	return errors.New(op + " failed")
}
