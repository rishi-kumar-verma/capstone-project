-- +goose Up
-- Phase 2, slice 2 (demo step 7): a transaction opened from an accepted offer in property-go keeps its id.
-- The unique key keeps one transaction per offer, even when two coordinators open it at once.
ALTER TABLE transactions ADD COLUMN offer_id uuid;
ALTER TABLE transactions ADD CONSTRAINT transactions_offer_id_key UNIQUE (offer_id);

-- +goose Down
ALTER TABLE transactions DROP CONSTRAINT transactions_offer_id_key;
ALTER TABLE transactions DROP COLUMN offer_id;
