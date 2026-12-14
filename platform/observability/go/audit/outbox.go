package audit

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// OutboxSchema creates the outbox. Each service puts the same statements in its own migrations
// (transaction-go: migrations/00002_audit_outbox.sql); the kit's tests create the table from here.
const OutboxSchema = `CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;`

// Execer is what Record needs from a database transaction; pgx.Tx has it.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// Record adds e to the outbox through tx, so it commits or rolls back with the change it describes.
func Record(ctx context.Context, tx Execer, e Event) error {
	details := e.Details
	if details == nil {
		details = map[string]string{}
	}
	_, err := tx.Exec(ctx, `INSERT INTO audit_outbox
		(event_id, occurred_at, source, actor_id, role, action, resource_type, resource_id, outcome, details, request_id, correlation_id, trace_id)
		VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7, NULLIF($8, ''), $9, $10, NULLIF($11, ''), NULLIF($12, ''), NULLIF($13, ''))`,
		e.ID, e.OccurredAt, e.Source, e.ActorID, e.Role, e.Action, e.ResourceType, e.ResourceID, string(e.Outcome), details,
		e.RequestID, e.CorrelationID, e.TraceID)
	if err != nil {
		return fmt.Errorf("record audit event: %w", err)
	}
	return nil
}

// Result says what became of a claimed batch: Sent events leave the outbox; Failed events
// (event id → reason) stay, marked failed, and are never sent again.
type Result struct {
	Sent   []string
	Failed map[string]string
}

// PostgresOutbox is the audit_outbox table in the service's own database.
type PostgresOutbox struct {
	Pool *pgxpool.Pool
}

// Claim locks up to limit unsent events, oldest first, hands them to fn and applies its Result, all in
// one transaction. The rows stay locked while fn runs and other relays skip them (SKIP LOCKED), so no
// two relays send the same event. An error from fn rolls everything back.
func (o PostgresOutbox) Claim(ctx context.Context, limit int, fn func([]Event) (Result, error)) (int, error) {
	sent := 0
	err := pgx.BeginFunc(ctx, o.Pool, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT event_id::text, occurred_at, source, actor_id, coalesce(role, ''), action,
				resource_type, coalesce(resource_id, ''), outcome, details, coalesce(request_id, ''),
				coalesce(correlation_id, ''), coalesce(trace_id, '')
			FROM audit_outbox WHERE failed_at IS NULL
			ORDER BY occurred_at, event_id LIMIT $1 FOR UPDATE SKIP LOCKED`, limit)
		if err != nil {
			return err
		}
		events, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Event, error) {
			var e Event
			var outcome string
			err := row.Scan(&e.ID, &e.OccurredAt, &e.Source, &e.ActorID, &e.Role, &e.Action, &e.ResourceType, &e.ResourceID,
				&outcome, &e.Details, &e.RequestID, &e.CorrelationID, &e.TraceID)
			e.Outcome = Outcome(outcome)
			e.OccurredAt = e.OccurredAt.UTC()
			return e, err
		})
		if err != nil || len(events) == 0 {
			return err
		}
		result, err := fn(events)
		if err != nil {
			return err
		}
		if len(result.Sent) > 0 {
			if _, err := tx.Exec(ctx, `DELETE FROM audit_outbox WHERE event_id = ANY($1::uuid[])`, result.Sent); err != nil {
				return err
			}
		}
		for id, reason := range result.Failed {
			if _, err := tx.Exec(ctx, `UPDATE audit_outbox SET failed_at = now(), error = $2 WHERE event_id = $1`, id, reason); err != nil {
				return err
			}
		}
		sent = len(result.Sent)
		return nil
	})
	return sent, err
}

// Counts reports the events waiting to be sent and those compliance-node rejected.
func (o PostgresOutbox) Counts(ctx context.Context) (pending, failed int64, err error) {
	err = o.Pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE failed_at IS NULL), count(*) FILTER (WHERE failed_at IS NOT NULL)
		FROM audit_outbox`).Scan(&pending, &failed)
	return pending, failed, err
}
