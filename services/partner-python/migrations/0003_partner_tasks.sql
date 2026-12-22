-- Partner tasks as they are assigned and followed. The tables have held no data, so the new columns need no
-- defaults for old rows. The partner's company replaces the assignee: partners do not sign in.
-- Should a database hold tasks after all, stop here with a clear message rather than on a null column.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM partner_tasks) THEN
        RAISE EXCEPTION 'partner_tasks holds rows: move them by hand before this migration';
    END IF;
END $$;
ALTER TABLE partner_tasks DROP COLUMN assignee;
ALTER TABLE partner_tasks ADD COLUMN address text NOT NULL;
ALTER TABLE partner_tasks ADD COLUMN company text NOT NULL;
-- The newest partner_status row's status, kept here so open tasks can be found without reading the history.
ALTER TABLE partner_tasks ADD COLUMN status text NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'in_progress', 'blocked', 'done', 'escalated'));
-- The idempotency key (ADR-005): one task per request, even when two copies of it arrive at once.
ALTER TABLE partner_tasks ADD COLUMN request_id text UNIQUE;
CREATE INDEX partner_tasks_transaction ON partner_tasks (transaction_id);
CREATE INDEX partner_tasks_open_due ON partner_tasks (due_at) WHERE status <> 'done';

-- Audit events wait here until the relay hands them to compliance-node (ADR-009).
-- The same statements as OUTBOX_SCHEMA in the Python kit.
CREATE TABLE audit_outbox (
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
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;
