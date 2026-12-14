-- Up Migration
-- The audit trail (ADR-009). Events arrive from every service through ComplianceService.recordAuditEvents.
-- Phase 1 created audit_events empty and nothing wrote to it, so the new NOT NULL columns need no backfill.
ALTER TABLE audit_events
    ADD COLUMN event_id    uuid        NOT NULL,
    ADD COLUMN recorded_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN source      text        NOT NULL,
    ADD COLUMN role        text,
    ADD COLUMN outcome     text        NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
    ADD COLUMN request_id  text,
    ADD COLUMN trace_id    text,
    ADD CONSTRAINT audit_events_event_id_key UNIQUE (event_id);

CREATE INDEX audit_events_recent ON audit_events (occurred_at DESC, id DESC);
CREATE INDEX audit_events_actor  ON audit_events (actor_id, occurred_at DESC);
CREATE INDEX audit_events_action ON audit_events (action, occurred_at DESC);

-- Append-only. The service role owns the table, so it could grant itself the privileges back:
-- the triggers refuse the changes even then.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM PUBLIC, CURRENT_USER;

CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_events_no_change BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION audit_events_append_only();

-- Down Migration
DROP TRIGGER audit_events_no_truncate ON audit_events;
DROP TRIGGER audit_events_no_change ON audit_events;
DROP FUNCTION audit_events_append_only();
GRANT UPDATE, DELETE, TRUNCATE ON audit_events TO CURRENT_USER;
DROP INDEX audit_events_action;
DROP INDEX audit_events_actor;
DROP INDEX audit_events_recent;
ALTER TABLE audit_events
    DROP CONSTRAINT audit_events_event_id_key,
    DROP COLUMN trace_id,
    DROP COLUMN request_id,
    DROP COLUMN outcome,
    DROP COLUMN role,
    DROP COLUMN source,
    DROP COLUMN recorded_at,
    DROP COLUMN event_id;
