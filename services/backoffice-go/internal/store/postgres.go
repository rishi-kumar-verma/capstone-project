package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/platform/observability/audit"
)

// Postgres stores agents in the service's own schema (selected by the role's search_path).
type Postgres struct {
	pool *pgxpool.Pool
}

func NewPostgres(pool *pgxpool.Pool) *Postgres { return &Postgres{pool: pool} }

const uniqueViolation = "23505"

const selectAgents = `SELECT a.id::text, a.full_name, a.email, o.id::text, o.name, o.region, a.status, a.created_at,
	l.state, l.number, l.expires_on, l.verification, coalesce(l.decided_by, ''), l.decided_at, coalesce(l.rejection_reason, '')
	FROM agents a JOIN offices o ON o.id = a.office_id JOIN licenses l ON l.agent_id = a.id`

func (p *Postgres) Offices(ctx context.Context) ([]domain.Office, error) {
	rows, err := p.pool.Query(ctx, `SELECT id::text, name, region FROM offices ORDER BY name`)
	if err != nil {
		return nil, fmt.Errorf("list offices: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Office, error) {
		var o domain.Office
		err := row.Scan(&o.ID, &o.Name, &o.Region)
		return o, err
	})
}

func (p *Postgres) CreateAgent(ctx context.Context, a domain.Agent, event audit.Event) error {
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `INSERT INTO agents (id, email, full_name, office_id, status, created_at)
			VALUES ($1, $2, $3, $4, $5, $6)`, a.ID, a.Email, a.Name, a.Office.ID, string(a.Status), a.CreatedAt); err != nil {
			return err
		}
		l := a.License
		if _, err := tx.Exec(ctx, `INSERT INTO licenses (id, agent_id, state, number, expires_on, verification)
			VALUES ($1, $2, $3, $4, $5, $6)`, uuid.NewString(), a.ID, l.State, l.Number, l.ExpiresOn, string(l.Status)); err != nil {
			return err
		}
		return audit.Record(ctx, tx, event)
	})
	return writeError(err, "insert agent")
}

func (p *Postgres) GetAgent(ctx context.Context, id string) (domain.Agent, error) {
	if uuid.Validate(id) != nil {
		return domain.Agent{}, ErrNotFound
	}
	return scanOne(p.pool.QueryRow(ctx, selectAgents+` WHERE a.id = $1`, id))
}

func (p *Postgres) FindAgentByEmail(ctx context.Context, email string) (domain.Agent, error) {
	return scanOne(p.pool.QueryRow(ctx, selectAgents+` WHERE a.email = lower(trim($1))`, email))
}

func (p *Postgres) ListAgents(ctx context.Context, f Filter, page, size int) ([]domain.Agent, int, error) {
	args := []any{}
	where := []string{"TRUE"}
	if f.Status != "" {
		args = append(args, string(f.Status))
		where = append(where, fmt.Sprintf("a.status = $%d", len(args)))
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		args = append(args, "%"+q+"%")
		where = append(where, fmt.Sprintf("(a.full_name ILIKE $%d OR a.email ILIKE $%d)", len(args), len(args)))
	}
	cond := strings.Join(where, " AND ")

	var total int
	if err := p.pool.QueryRow(ctx, "SELECT count(*) FROM agents a WHERE "+cond, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count agents: %w", err)
	}
	args = append(args, size, (page-1)*size)
	rows, err := p.pool.Query(ctx, fmt.Sprintf("%s WHERE %s ORDER BY a.created_at DESC, a.id LIMIT $%d OFFSET $%d",
		selectAgents, cond, len(args)-1, len(args)), args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list agents: %w", err)
	}
	agents, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (domain.Agent, error) { return scanAgent(row) })
	return agents, total, err
}

func (p *Postgres) UpdateAgent(ctx context.Context, id string, fn func(*domain.Agent) (*audit.Event, error)) (domain.Agent, error) {
	if uuid.Validate(id) != nil {
		return domain.Agent{}, ErrNotFound
	}
	var result domain.Agent
	err := pgx.BeginFunc(ctx, p.pool, func(tx pgx.Tx) error {
		a, err := scanOne(tx.QueryRow(ctx, selectAgents+` WHERE a.id = $1 FOR UPDATE OF a, l`, id))
		if err != nil {
			return err
		}
		event, err := fn(&a)
		if err != nil {
			return err
		}
		result = a
		if event == nil {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE agents SET status = $2 WHERE id = $1`, a.ID, string(a.Status)); err != nil {
			return err
		}
		l := a.License
		if _, err := tx.Exec(ctx, `UPDATE licenses SET state = $2, number = $3, expires_on = $4, verification = $5,
			decided_by = NULLIF($6, ''), decided_at = $7, rejection_reason = NULLIF($8, '') WHERE agent_id = $1`,
			a.ID, l.State, l.Number, l.ExpiresOn, string(l.Status), l.DecidedBy, l.DecidedAt, l.RejectionReason); err != nil {
			return err
		}
		return audit.Record(ctx, tx, *event)
	})
	if err != nil {
		return domain.Agent{}, writeError(err, "update agent")
	}
	return result, nil
}

// row is a pgx.Row or a pgx.CollectableRow.
type row interface {
	Scan(dest ...any) error
}

func scanAgent(r row) (domain.Agent, error) {
	var a domain.Agent
	var status, verification string
	err := r.Scan(&a.ID, &a.Name, &a.Email, &a.Office.ID, &a.Office.Name, &a.Office.Region, &status, &a.CreatedAt,
		&a.License.State, &a.License.Number, &a.License.ExpiresOn, &verification, &a.License.DecidedBy,
		&a.License.DecidedAt, &a.License.RejectionReason)
	a.Status, a.License.Status = domain.AgentStatus(status), domain.LicenseStatus(verification)
	return a, err
}

func scanOne(r pgx.Row) (domain.Agent, error) {
	a, err := scanAgent(r)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Agent{}, ErrNotFound
	}
	if err != nil {
		return domain.Agent{}, fmt.Errorf("get agent: %w", err)
	}
	return a, nil
}

// writeError names the unique value a failed write collided with. Errors the store or fn chose
// (ErrNotFound, the domain's errors) pass through unchanged.
func writeError(err error, op string) error {
	var pgErr *pgconn.PgError
	switch {
	case err == nil:
		return nil
	case !errors.As(err, &pgErr):
		return err
	case pgErr.Code == uniqueViolation && pgErr.ConstraintName == "agents_email_key":
		return ErrEmailTaken
	case pgErr.Code == uniqueViolation && pgErr.ConstraintName == "licenses_state_number_key":
		return ErrLicenseTaken
	}
	return fmt.Errorf("%s: %w", op, err)
}
