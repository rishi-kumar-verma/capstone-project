-- PartnerTask record: third-party work assigned for a transaction, with SLA and idempotent callbacks.
CREATE TABLE partner_tasks (
    id              uuid PRIMARY KEY,
    transaction_id         uuid        NOT NULL,
    partner         text        NOT NULL,
    kind            text        NOT NULL,
    status          text        NOT NULL DEFAULT 'assigned',
    sla_due_at      timestamptz,
    attempts        integer     NOT NULL DEFAULT 0,
    idempotency_key text UNIQUE,
    created_at      timestamptz NOT NULL DEFAULT now()
);
