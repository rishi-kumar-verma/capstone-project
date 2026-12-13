-- Up Migration
-- CommissionPlan record (SRS 2.2): rules for gross-to-net allocation.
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

-- Down Migration
DROP TABLE commission_plans;
