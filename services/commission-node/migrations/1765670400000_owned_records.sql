-- Up Migration
-- Owned records of Commission & Payout (requirements doc): CommissionPlan, Calculation, Payout.
-- Replaces the first pass's commission_plans table, which never held data.
-- Splits are basis points (7000 = 70%); money is in minor units with an ISO 4217 currency.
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

-- Down Migration
DROP TABLE payouts;
DROP TABLE calculations;
DROP TABLE commission_plans;
CREATE TABLE commission_plans (
    id             uuid PRIMARY KEY,
    name           text          NOT NULL,
    split_pct      numeric(5, 2) NOT NULL CHECK (split_pct BETWEEN 0 AND 100),
    cap_minor      bigint,
    currency       char(3)       NOT NULL DEFAULT 'USD',
    effective_from date          NOT NULL,
    effective_to   date,
    created_at     timestamptz   NOT NULL DEFAULT now()
);
