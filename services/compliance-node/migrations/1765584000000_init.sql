-- Up Migration
-- Owned records of Compliance & Documents (requirements doc): Document, Checklist, Review, AuditEvent.
-- Document files live in MinIO under object_key; a new upload of the same name is a new version.
CREATE TABLE documents (
    id             uuid PRIMARY KEY,
    transaction_id text        NOT NULL,
    name           text        NOT NULL,
    content_type   text        NOT NULL,
    object_key     text        NOT NULL,
    version        int         NOT NULL DEFAULT 1,
    uploaded_by    text        NOT NULL,
    uploaded_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (transaction_id, name, version)
);

CREATE TABLE checklists (
    id             uuid PRIMARY KEY,
    transaction_id text        NOT NULL UNIQUE,
    items          jsonb       NOT NULL DEFAULT '[]',
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
    id             uuid PRIMARY KEY,
    transaction_id text NOT NULL,
    status         text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewer_id    text,
    notes          text,
    decided_at     timestamptz
);

CREATE TABLE audit_events (
    id             bigserial PRIMARY KEY,
    occurred_at    timestamptz NOT NULL DEFAULT now(),
    actor_id       text        NOT NULL,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    correlation_id text,
    details        jsonb       NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_events_resource ON audit_events (resource_type, resource_id, occurred_at);

-- Down Migration
DROP TABLE audit_events;
DROP TABLE reviews;
DROP TABLE checklists;
DROP TABLE documents;
