-- +goose Up
-- Phase 2, slice 2 (demo steps 1-2): the offices agents join, license decisions, and the audit outbox.
-- Office ids are fixed so tests and demos can name them (store.SeededOffices).
INSERT INTO offices (id, name, region) VALUES
    ('00000000-0000-4000-8000-000000000001', 'Downtown', 'Central'),
    ('00000000-0000-4000-8000-000000000002', 'Uptown', 'North'),
    ('00000000-0000-4000-8000-000000000003', 'Waterfront', 'South');

-- One license per agent in this slice. A decision records who made it, when, and why a license was rejected.
ALTER TABLE licenses
    ADD COLUMN decided_by       text,
    ADD COLUMN decided_at       timestamptz,
    ADD COLUMN rejection_reason text,
    ADD CONSTRAINT licenses_one_per_agent UNIQUE (agent_id);

CREATE INDEX agents_created_idx ON agents (created_at DESC);

-- Audit events wait here until audit.Relay hands them to compliance-node (ADR-009).
-- The same statements as audit.OutboxSchema in the Go kit; the store tests read this table through the kit.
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

-- +goose Down
DROP TABLE audit_outbox;
DROP INDEX agents_created_idx;
ALTER TABLE licenses
    DROP CONSTRAINT licenses_one_per_agent,
    DROP COLUMN rejection_reason,
    DROP COLUMN decided_at,
    DROP COLUMN decided_by;
DELETE FROM offices WHERE id IN (
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000003');
