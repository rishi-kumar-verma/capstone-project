-- Up Migration
-- Every request id a saved calculation was made with, and its transaction (ADR-005, ADR-014). Replacing a draft deletes
-- its row, and with it calculations.request_id; this table remembers the request, so a late repeat is answered rather
-- than calculated again.
CREATE TABLE calculation_requests (
    request_id     text PRIMARY KEY,
    transaction_id text NOT NULL
);
INSERT INTO calculation_requests (request_id, transaction_id)
    SELECT request_id, transaction_id FROM calculations WHERE request_id IS NOT NULL;

-- When the commission became paid: its last payout was paid, or it had nothing to pay out.
ALTER TABLE calculations ADD COLUMN paid_at timestamptz;
UPDATE calculations c SET paid_at = (SELECT max(p.paid_at) FROM payouts p WHERE p.calculation_id = c.id) WHERE c.status = 'paid';

-- Lookups by transaction alone: the partial unique index (calculations_one_live) skips rejected calculations.
CREATE INDEX calculations_transaction ON calculations (transaction_id);

-- Down Migration
DROP INDEX calculations_transaction;
ALTER TABLE calculations DROP COLUMN paid_at;
DROP TABLE calculation_requests;
