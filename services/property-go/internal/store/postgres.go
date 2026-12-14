package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability/audit"
	"brokerflow/property-go/internal/domain"
)

// Postgres stores listings in the service's own schema (selected by the role's search_path).
type Postgres struct {
	pool *pgxpool.Pool
}

func NewPostgres(pool *pgxpool.Pool) *Postgres { return &Postgres{pool: pool} }

const selectListings = `SELECT l.id::text, p.id::text, p.address, p.city, p.state, p.postal_code, p.property_type,
	p.bedrooms, p.bathrooms::float8, p.square_feet, l.agent_id, l.agent_name, l.agent_email, l.office,
	l.seller_name, coalesce(l.seller_email, ''), l.list_price_minor, l.status, l.created_at, l.published_at,
	(SELECT count(*) FROM offers c WHERE c.listing_id = l.id)
	FROM listings l JOIN properties p ON p.id = l.property_id`

const selectOffers = `SELECT id::text, listing_id::text, buyer_name, coalesce(buyer_email, ''), amount_minor, status,
	received_at, decided_at, coalesce(decision_reason, '') FROM offers`

func (p *Postgres) CreateListing(ctx context.Context, l domain.Listing, event audit.Event) error {
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		pr := l.Property
		if _, err := tx.Exec(ctx, `INSERT INTO properties
			(id, address, city, state, postal_code, property_type, bedrooms, bathrooms, square_feet, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
			pr.ID, pr.Address, pr.City, pr.State, pr.PostalCode, string(pr.Type), pr.Bedrooms, pr.Bathrooms, pr.SquareFeet, l.CreatedAt); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO listings
			(id, property_id, agent_id, agent_name, agent_email, office, seller_name, seller_email, status, list_price_minor, currency, created_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, NULLIF($8, ''), $9, $10, $11, $12)`,
			l.ID, pr.ID, l.Agent.ID, l.Agent.Name, l.Agent.Email, l.Agent.Office, l.Seller.Name, l.Seller.Email,
			string(l.Status), l.ListPriceCents, domain.Currency, l.CreatedAt); err != nil {
			return err
		}
		return audit.Record(ctx, tx, event)
	})
	if err != nil {
		return fmt.Errorf("insert listing: %w", err)
	}
	return nil
}

func (p *Postgres) GetListing(ctx context.Context, scope Scope, id string) (domain.Listing, error) {
	return getListing(ctx, p.pool, scope, id)
}

// scopeCondition is the SQL form of Scope.Allows for a query over "listings l".
// It appends its parameter to args and returns the condition.
func scopeCondition(scope Scope, args *[]any) string {
	if !scope.Own {
		return "TRUE"
	}
	email := strings.TrimSpace(scope.Email)
	if email == "" {
		return "FALSE"
	}
	*args = append(*args, email)
	return fmt.Sprintf("lower(l.agent_email) = lower($%d)", len(*args))
}

func (p *Postgres) ListListings(ctx context.Context, scope Scope, f Filter, page, size int) ([]domain.Listing, int, error) {
	args := []any{}
	where := []string{scopeCondition(scope, &args)}
	if f.Status != "" {
		args = append(args, string(f.Status))
		where = append(where, fmt.Sprintf("l.status = $%d", len(args)))
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		args = append(args, "%"+q+"%")
		n := len(args)
		where = append(where, fmt.Sprintf("(p.address ILIKE $%d OR p.city ILIKE $%d OR p.postal_code ILIKE $%d OR l.agent_name ILIKE $%d)", n, n, n, n))
	}
	cond := strings.Join(where, " AND ")

	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM listings l JOIN properties p ON p.id = l.property_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count listings: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf("%s WHERE %s ORDER BY l.created_at DESC, l.id LIMIT $%d OFFSET $%d",
		selectListings, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list listings: %w", err)
	}
	listings, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Listing, error) { return scanListing(row) })
	return listings, total, err
}

func (p *Postgres) UpdateListing(ctx context.Context, scope Scope, id string, fn func(*domain.Listing) (*audit.Event, error)) (domain.Listing, error) {
	if uuid.Validate(id) != nil {
		return domain.Listing{}, ErrNotFound
	}
	var result domain.Listing
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		// Lock the listing first, so two people deciding offers on it take turns.
		if _, err := tx.Exec(ctx, `SELECT 1 FROM listings WHERE id = $1 FOR UPDATE`, id); err != nil {
			return err
		}
		l, err := getListing(ctx, tx, scope, id)
		if err != nil {
			return err
		}
		event, err := fn(&l)
		if err != nil {
			return err
		}
		result = l
		if event == nil {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE listings SET status = $2, published_at = $3 WHERE id = $1`,
			l.ID, string(l.Status), l.PublishedAt); err != nil {
			return err
		}
		for _, o := range l.Offers {
			if _, err := tx.Exec(ctx, `INSERT INTO offers
				(id, listing_id, buyer_name, buyer_email, amount_minor, currency, status, received_at, decided_at, decision_reason)
				VALUES ($1, $2, $3, NULLIF($4, ''), $5, $6, $7, $8, $9, NULLIF($10, ''))
				ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, decided_at = EXCLUDED.decided_at,
					decision_reason = EXCLUDED.decision_reason`,
				o.ID, l.ID, o.Buyer.Name, o.Buyer.Email, o.AmountCents, domain.Currency, string(o.Status),
				o.ReceivedAt, o.DecidedAt, o.DecisionReason); err != nil {
				return err
			}
		}
		return audit.Record(ctx, tx, *event)
	})
	if err != nil {
		return domain.Listing{}, err
	}
	result.OfferCount = len(result.Offers)
	return result, nil
}

func (p *Postgres) ListingOfOffer(ctx context.Context, offerID string) (string, error) {
	if uuid.Validate(offerID) != nil {
		return "", ErrNotFound
	}
	var id string
	err := p.pool.QueryRow(ctx, `SELECT listing_id::text FROM offers WHERE id = $1`, offerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("listing of offer: %w", err)
	}
	return id, nil
}

func (p *Postgres) AcceptedOffers(ctx context.Context, scope Scope, page, size int) ([]domain.OfferWithListing, int, error) {
	args := []any{}
	cond := "o.status = 'accepted' AND " + scopeCondition(scope, &args)
	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM offers o JOIN listings l ON l.id = o.listing_id WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count accepted offers: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf(`SELECT o.id::text, o.listing_id::text FROM offers o JOIN listings l ON l.id = o.listing_id
		WHERE %s ORDER BY o.decided_at DESC, o.id LIMIT $%d OFFSET $%d`, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list accepted offers: %w", err)
	}
	type pair struct{ offerID, listingID string }
	pairs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (pair, error) {
		var found pair
		err := row.Scan(&found.offerID, &found.listingID)
		return found, err
	})
	if err != nil {
		return nil, 0, err
	}
	out := make([]domain.OfferWithListing, 0, len(pairs))
	for _, pr := range pairs {
		l, err := getListing(ctx, p.pool, All, pr.listingID) // already filtered by scope above
		if err != nil {
			return nil, 0, err
		}
		o, _ := l.Offer(pr.offerID)
		l.Offers = nil
		out = append(out, domain.OfferWithListing{Offer: o, Listing: l})
	}
	return out, total, nil
}

type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func getListing(ctx context.Context, q querier, scope Scope, id string) (domain.Listing, error) {
	if uuid.Validate(id) != nil {
		return domain.Listing{}, ErrNotFound
	}
	l, err := scanListing(q.QueryRow(ctx, selectListings+` WHERE l.id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Listing{}, ErrNotFound
	}
	if err != nil {
		return domain.Listing{}, fmt.Errorf("get listing: %w", err)
	}
	if !scope.Allows(l) {
		return domain.Listing{}, ErrNotFound
	}
	rows, err := q.Query(ctx, selectOffers+` WHERE listing_id = $1 ORDER BY received_at DESC, id`, id)
	if err != nil {
		return domain.Listing{}, fmt.Errorf("get offers: %w", err)
	}
	l.Offers, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Offer, error) {
		var o domain.Offer
		var status string
		err := row.Scan(&o.ID, &o.ListingID, &o.Buyer.Name, &o.Buyer.Email, &o.AmountCents, &status, &o.ReceivedAt, &o.DecidedAt, &o.DecisionReason)
		o.Status = domain.OfferStatus(status)
		return o, err
	})
	return l, err
}

// row is a pgx.Row or a pgx.CollectableRow.
type row interface {
	Scan(dest ...any) error
}

func scanListing(r row) (domain.Listing, error) {
	var l domain.Listing
	var typ, status string
	err := r.Scan(&l.ID, &l.Property.ID, &l.Property.Address, &l.Property.City, &l.Property.State, &l.Property.PostalCode, &typ,
		&l.Property.Bedrooms, &l.Property.Bathrooms, &l.Property.SquareFeet, &l.Agent.ID, &l.Agent.Name, &l.Agent.Email, &l.Agent.Office,
		&l.Seller.Name, &l.Seller.Email, &l.ListPriceCents, &status, &l.CreatedAt, &l.PublishedAt, &l.OfferCount)
	l.Property.Type, l.Status = domain.PropertyType(typ), domain.ListingStatus(status)
	return l, err
}
