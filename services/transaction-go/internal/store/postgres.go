package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability/audit"
	"brokerflow/transaction-go/internal/domain"
)

// Postgres stores transactions in the service's own schema (selected by the role's search_path).
type Postgres struct {
	pool *pgxpool.Pool
}

func NewPostgres(pool *pgxpool.Pool) *Postgres { return &Postgres{pool: pool} }

const uniqueViolation = "23505"

func (p *Postgres) CreateTransaction(ctx context.Context, d domain.Transaction, requestID string, event audit.Event) (domain.Transaction, bool, error) {
	if requestID != "" {
		existing, err := p.getByRequest(ctx, requestID)
		if err == nil {
			return existing, true, nil
		}
		if !errors.Is(err, ErrNotFound) {
			return domain.Transaction{}, false, err
		}
	}
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO transactions
			(id, request_id, property_address, office, coordinator_id, accepted_date, closing_date, status, created_at, offer_id)
			VALUES ($1, NULLIF($2, ''), $3, $4, $5, $6, $7, $8, $9, NULLIF($10, '')::uuid)`,
			d.ID, requestID, d.PropertyAddress, d.Office, d.CoordinatorID, d.Accepted, d.Closing, int16(d.Status), d.CreatedAt, d.OfferID)
		if err != nil {
			return err
		}
		for i, party := range d.Parties {
			if _, err := tx.Exec(ctx, `INSERT INTO parties (transaction_id, position, role, name, email, organization)
				VALUES ($1, $2, $3, $4, NULLIF($5, ''), NULLIF($6, ''))`,
				d.ID, i, int16(party.Role), party.Name, party.Email, party.Organization); err != nil {
				return err
			}
		}
		for _, m := range d.Milestones {
			if _, err := tx.Exec(ctx, `INSERT INTO milestones
				(id, transaction_id, type, title, due_date, owner_role, status, depends_on, evidence, completed_at, completed_by)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULLIF($9, ''), $10, NULLIF($11, ''))`,
				m.ID, d.ID, int16(m.Type), m.Title, m.Due, m.OwnerRole, int16(m.Status), toInt16s(m.DependsOn),
				m.Evidence, m.CompletedAt, m.CompletedBy); err != nil {
				return err
			}
		}
		return audit.Record(ctx, tx, event)
	})
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == uniqueViolation {
		switch {
		case pgErr.ConstraintName == "transactions_offer_id_key":
			// Lost a race with a concurrent open of the same offer.
			existing, getErr := p.TransactionForOffer(ctx, d.OfferID)
			return existing, true, getErr
		case requestID != "":
			// Lost a race with a concurrent request using the same idempotency key.
			existing, getErr := p.getByRequest(ctx, requestID)
			return existing, true, getErr
		}
	}
	if err != nil {
		return domain.Transaction{}, false, fmt.Errorf("insert transaction: %w", err)
	}
	created, err := p.GetTransaction(ctx, All, d.ID)
	return created, false, err
}

func (p *Postgres) getByRequest(ctx context.Context, requestID string) (domain.Transaction, error) {
	var id string
	err := p.pool.QueryRow(ctx, `SELECT id::text FROM transactions WHERE request_id = $1`, requestID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, err
	}
	return p.GetTransaction(ctx, All, id)
}

func (p *Postgres) TransactionForOffer(ctx context.Context, offerID string) (domain.Transaction, error) {
	if uuid.Validate(offerID) != nil {
		return domain.Transaction{}, ErrNotFound
	}
	var id string
	err := p.pool.QueryRow(ctx, `SELECT id::text FROM transactions WHERE offer_id = $1`, offerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("transaction for offer: %w", err)
	}
	return p.GetTransaction(ctx, All, id)
}

func (p *Postgres) TransactionsForOffers(ctx context.Context, offerIDs []string) (map[string]string, error) {
	out := map[string]string{}
	if len(offerIDs) == 0 {
		return out, nil
	}
	rows, err := p.pool.Query(ctx, `SELECT offer_id::text, id::text FROM transactions WHERE offer_id = ANY($1::text[]::uuid[])`, offerIDs)
	if err != nil {
		return nil, fmt.Errorf("transactions for offers: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var offerID, id string
		if err := rows.Scan(&offerID, &id); err != nil {
			return nil, err
		}
		out[offerID] = id
	}
	return out, rows.Err()
}

func (p *Postgres) GetTransaction(ctx context.Context, scope Scope, id string) (domain.Transaction, error) {
	return getTransaction(ctx, p.pool, scope, id, false)
}

// scopeCondition is the SQL form of Scope.Allows for a query over "transactions t".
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
	return fmt.Sprintf(`EXISTS (SELECT 1 FROM parties p WHERE p.transaction_id = t.id
		AND p.role IN (%d, %d) AND lower(trim(p.email)) = lower($%d))`, domain.BuyerAgent, domain.ListingAgent, len(*args))
}

func (p *Postgres) ListTransactions(ctx context.Context, scope Scope, f Filter, page, size int) ([]domain.Transaction, int, error) {
	args := []any{}
	where := []string{scopeCondition(scope, &args)}
	if f.Status != 0 {
		args = append(args, int16(f.Status))
		where = append(where, fmt.Sprintf("status = $%d", len(args)))
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		args = append(args, "%"+q+"%")
		where = append(where, fmt.Sprintf("(property_address ILIKE $%d OR office ILIKE $%d)", len(args), len(args)))
	}
	cond := strings.Join(where, " AND ")

	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM transactions t WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count transactions: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf(
		"SELECT t.id::text FROM transactions t WHERE %s ORDER BY t.created_at DESC, t.id LIMIT $%d OFFSET $%d",
		cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list transactions: %w", err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, 0, err
	}
	transactions := make([]domain.Transaction, 0, len(ids))
	for _, id := range ids {
		d, err := p.GetTransaction(ctx, All, id) // already filtered by scope above
		if err != nil {
			return nil, 0, err
		}
		transactions = append(transactions, d)
	}
	return transactions, total, nil
}

func (p *Postgres) UpdateTransaction(ctx context.Context, scope Scope, id string, fn func(*domain.Transaction) (*audit.Event, error)) (domain.Transaction, error) {
	var result domain.Transaction
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		d, err := getTransaction(ctx, tx, scope, id, true)
		if err != nil {
			return err
		}
		event, err := fn(&d)
		if err != nil {
			return err
		}
		result = d
		if event == nil {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE transactions SET status = $2, updated_at = now() WHERE id = $1`,
			d.ID, int16(d.Status)); err != nil {
			return err
		}
		for _, m := range d.Milestones {
			if _, err := tx.Exec(ctx, `UPDATE milestones
				SET status = $2, evidence = NULLIF($3, ''), completed_at = $4, completed_by = NULLIF($5, '')
				WHERE id = $1`, m.ID, int16(m.Status), m.Evidence, m.CompletedAt, m.CompletedBy); err != nil {
				return err
			}
		}
		return audit.Record(ctx, tx, *event)
	})
	return result, err
}

// Stats loads only what the counts need: every visible transaction's status, plus the
// milestones of the visible ACTIVE ones, then applies the domain rules.
func (p *Postgres) Stats(ctx context.Context, scope Scope, today time.Time) (domain.Stats, error) {
	args := []any{}
	cond := scopeCondition(scope, &args)
	rows, err := p.pool.Query(ctx, "SELECT t.id::text, t.status FROM transactions t WHERE "+cond, args...)
	if err != nil {
		return domain.Stats{}, fmt.Errorf("stats transactions: %w", err)
	}
	transactions, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Transaction, error) {
		var d domain.Transaction
		var status int16
		err := row.Scan(&d.ID, &status)
		d.Status = domain.TransactionStatus(status)
		return d, err
	})
	if err != nil {
		return domain.Stats{}, err
	}
	index := make(map[string]int, len(transactions))
	for i, d := range transactions {
		index[d.ID] = i
	}
	args = append(args, int16(domain.Active))
	rows, err = p.pool.Query(ctx, fmt.Sprintf(`SELECT m.transaction_id::text, m.type, m.due_date, m.status, m.depends_on
		FROM milestones m JOIN transactions t ON t.id = m.transaction_id
		WHERE t.status = $%d AND %s ORDER BY m.transaction_id, m.type`, len(args), cond), args...)
	if err != nil {
		return domain.Stats{}, fmt.Errorf("stats milestones: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var transactionID string
		var m domain.Milestone
		var typ, st int16
		var deps []int16
		if err := rows.Scan(&transactionID, &typ, &m.Due, &st, &deps); err != nil {
			return domain.Stats{}, err
		}
		m.Type, m.Status = domain.MilestoneType(typ), domain.MilestoneStatus(st)
		for _, dep := range deps {
			m.DependsOn = append(m.DependsOn, domain.MilestoneType(dep))
		}
		if i, ok := index[transactionID]; ok {
			transactions[i].Milestones = append(transactions[i].Milestones, m)
		}
	}
	if err := rows.Err(); err != nil {
		return domain.Stats{}, err
	}
	return domain.ComputeStats(transactions, today), nil
}

type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func getTransaction(ctx context.Context, q querier, scope Scope, id string, forUpdate bool) (domain.Transaction, error) {
	if uuid.Validate(id) != nil {
		return domain.Transaction{}, ErrNotFound
	}
	lock := ""
	if forUpdate {
		lock = " FOR UPDATE"
	}
	var d domain.Transaction
	var status int16
	err := q.QueryRow(ctx, `SELECT id::text, property_address, office, coordinator_id, accepted_date, closing_date,
		status, created_at, coalesce(offer_id::text, '') FROM transactions WHERE id = $1`+lock, id).
		Scan(&d.ID, &d.PropertyAddress, &d.Office, &d.CoordinatorID, &d.Accepted, &d.Closing, &status, &d.CreatedAt, &d.OfferID)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Transaction{}, ErrNotFound
	}
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("get transaction: %w", err)
	}
	d.Status = domain.TransactionStatus(status)

	rows, err := q.Query(ctx, `SELECT role, name, coalesce(email, ''), coalesce(organization, '')
		FROM parties WHERE transaction_id = $1 ORDER BY position`, id)
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("get parties: %w", err)
	}
	d.Parties, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Party, error) {
		var p domain.Party
		var role int16
		err := row.Scan(&role, &p.Name, &p.Email, &p.Organization)
		p.Role = domain.PartyRole(role)
		return p, err
	})
	if err != nil {
		return domain.Transaction{}, err
	}

	rows, err = q.Query(ctx, `SELECT id::text, type, title, due_date, owner_role, status, depends_on,
		coalesce(evidence, ''), completed_at, coalesce(completed_by, '')
		FROM milestones WHERE transaction_id = $1 ORDER BY type`, id)
	if err != nil {
		return domain.Transaction{}, fmt.Errorf("get milestones: %w", err)
	}
	d.Milestones, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Milestone, error) {
		var m domain.Milestone
		var typ, st int16
		var deps []int16
		var completedAt *time.Time
		err := row.Scan(&m.ID, &typ, &m.Title, &m.Due, &m.OwnerRole, &st, &deps, &m.Evidence, &completedAt, &m.CompletedBy)
		m.Type, m.Status, m.CompletedAt = domain.MilestoneType(typ), domain.MilestoneStatus(st), completedAt
		for _, dep := range deps {
			m.DependsOn = append(m.DependsOn, domain.MilestoneType(dep))
		}
		return m, err
	})
	if err != nil {
		return domain.Transaction{}, err
	}
	if !scope.Allows(d) {
		return domain.Transaction{}, ErrNotFound
	}
	return d, nil
}

func toInt16s(types []domain.MilestoneType) []int16 {
	out := make([]int16, 0, len(types))
	for _, t := range types {
		out = append(out, int16(t))
	}
	return out
}
