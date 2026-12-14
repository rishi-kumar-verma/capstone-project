-- +goose Up
-- Phase 2, slice 2 (demo steps 3-6): registering properties, publishing listings and deciding offers.
-- The tables have held no data, so the new NOT NULL columns need no default.
ALTER TABLE listings
    ADD COLUMN agent_name   text NOT NULL,
    ADD COLUMN agent_email  text NOT NULL,
    ADD COLUMN office       text NOT NULL,
    ADD COLUMN seller_name  text NOT NULL,
    ADD COLUMN seller_email text;
COMMENT ON COLUMN listings.agent_id IS 'The listing agent''s id in backoffice-go; name, email and office are copied at registration.';

ALTER TABLE offers
    ADD COLUMN buyer_email     text,
    ADD COLUMN decision_reason text;

ALTER TABLE properties ADD CONSTRAINT properties_type_check
    CHECK (property_type IN ('single_family', 'condo', 'townhouse', 'multi_family', 'land'));

CREATE INDEX listings_agent_email_idx ON listings (lower(agent_email));
CREATE INDEX listings_status_created_idx ON listings (status, created_at DESC);
CREATE INDEX offers_listing_idx ON offers (listing_id);
CREATE INDEX offers_status_decided_idx ON offers (status, decided_at DESC);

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
DROP INDEX offers_status_decided_idx;
DROP INDEX offers_listing_idx;
DROP INDEX listings_status_created_idx;
DROP INDEX listings_agent_email_idx;
ALTER TABLE properties DROP CONSTRAINT properties_type_check;
ALTER TABLE offers DROP COLUMN decision_reason, DROP COLUMN buyer_email;
ALTER TABLE listings
    DROP COLUMN seller_email,
    DROP COLUMN seller_name,
    DROP COLUMN office,
    DROP COLUMN agent_email,
    DROP COLUMN agent_name;
