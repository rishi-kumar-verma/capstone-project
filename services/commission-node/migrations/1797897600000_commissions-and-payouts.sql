-- Up Migration
-- Commission & Payout (ADR-014). Replaces the commission_plans, calculations and payouts tables of
-- 1765670400000_owned_records.sql, which never held data, with the ones the service uses, and adds the audit outbox.
-- Money is in minor units with an ISO 4217 currency; percentages are basis points (7000 = 70%).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM commission_plans)
       OR EXISTS (SELECT 1 FROM calculations)
       OR EXISTS (SELECT 1 FROM payouts) THEN
        RAISE EXCEPTION 'commission tables hold rows: stop and move them first';
    END IF;
END
$$;

DROP TABLE payouts;
DROP TABLE calculations;
DROP TABLE commission_plans;

CREATE TABLE commission_plans (
    id                  uuid        PRIMARY KEY,
    name                text        NOT NULL UNIQUE,
    agent_split_bps     int         NOT NULL CHECK (agent_split_bps BETWEEN 0 AND 10000),
    brokerage_fee_minor bigint      NOT NULL CHECK (brokerage_fee_minor BETWEEN 0 AND 1000000),
    referral_bps        int         NOT NULL CHECK (referral_bps BETWEEN 0 AND 5000),
    currency            char(3)     NOT NULL DEFAULT 'USD',
    request_id          text        UNIQUE,
    created_by          text        NOT NULL,
    created_at          timestamptz NOT NULL DEFAULT now()
);

INSERT INTO commission_plans (id, name, agent_split_bps, brokerage_fee_minor, referral_bps, created_by) VALUES
    ('5d1c0a52-0d3e-4f3c-9a51-7d0c2b6a7001', 'Standard 70/30', 7000, 39500, 2500, 'system'),
    ('5d1c0a52-0d3e-4f3c-9a51-7d0c2b6a7002', 'Senior 80/20', 8000, 29500, 2500, 'system');

CREATE TABLE calculations (
    id               uuid        PRIMARY KEY,
    transaction_id   text        NOT NULL,
    property_address text        NOT NULL,
    agent_id         text        NOT NULL,
    agent_name       text        NOT NULL,
    agent_email      text        NOT NULL,   -- lower-case: an agent's "own" commissions
    plan_id          uuid        NOT NULL REFERENCES commission_plans (id),
    plan_name        text        NOT NULL,
    rate_bps         int         NOT NULL CHECK (rate_bps BETWEEN 1 AND 1000),
    referral_payee   text,
    currency         char(3)     NOT NULL,
    breakdown        jsonb       NOT NULL,
    status           text        NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'payouts_generated', 'paid')),
    prepared_by      text        NOT NULL,
    prepared_at      timestamptz NOT NULL,
    submitted_at     timestamptz,
    decided_by       text,
    decided_at       timestamptz,
    rejection_reason text,
    request_id       text        UNIQUE,
    -- Maker-checker: whoever prepared a calculation cannot approve or reject it.
    CHECK (decided_by IS NULL OR decided_by <> prepared_by)
);
-- At most one calculation per transaction that is not rejected.
CREATE UNIQUE INDEX calculations_one_live ON calculations (transaction_id) WHERE status <> 'rejected';
CREATE INDEX calculations_newest ON calculations (prepared_at DESC);
CREATE INDEX calculations_agent ON calculations (agent_email);

CREATE TABLE payouts (
    id             uuid        PRIMARY KEY,
    calculation_id uuid        NOT NULL REFERENCES calculations (id),
    payee_type     text        NOT NULL CHECK (payee_type IN ('agent', 'referral')),
    payee          text        NOT NULL,
    amount_minor   bigint      NOT NULL CHECK (amount_minor > 0),
    currency       char(3)     NOT NULL,
    status         text        NOT NULL CHECK (status IN ('generated', 'paid')),
    generated_at   timestamptz NOT NULL,
    paid_at        timestamptz,
    paid_by        text,
    UNIQUE (calculation_id, payee_type)
);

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

-- Down Migration
DROP TABLE audit_outbox;
DROP TABLE payouts;
DROP TABLE calculations;
DROP TABLE commission_plans;

CREATE TABLE commission_plans (
    id                  uuid PRIMARY KEY,
    name                text    NOT NULL UNIQUE,
    agent_split_bps     int     NOT NULL CHECK (agent_split_bps BETWEEN 0 AND 10000),
    brokerage_fee_minor bigint  NOT NULL DEFAULT 0,
    referral_bps        int     NOT NULL DEFAULT 0,
    active              boolean NOT NULL DEFAULT true
);

CREATE TABLE calculations (
    id             uuid PRIMARY KEY,
    transaction_id text        NOT NULL,
    plan_id        uuid        NOT NULL REFERENCES commission_plans (id),
    gross_minor    bigint      NOT NULL,
    breakdown      jsonb       NOT NULL,
    status         text        NOT NULL CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
    prepared_by    text        NOT NULL,
    approved_by    text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    -- Maker-checker: whoever prepared a calculation cannot approve it.
    CHECK (approved_by IS NULL OR approved_by <> prepared_by)
);

CREATE TABLE payouts (
    id             uuid PRIMARY KEY,
    calculation_id uuid        NOT NULL REFERENCES calculations (id),
    payee          text        NOT NULL,
    amount_minor   bigint      NOT NULL,
    currency       char(3)     NOT NULL DEFAULT 'USD',
    status         text        NOT NULL CHECK (status IN ('pending', 'generated', 'paid')),
    generated_at   timestamptz
);
