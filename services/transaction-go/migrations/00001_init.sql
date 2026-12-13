-- +goose Up
CREATE TABLE transactions (
    id               uuid PRIMARY KEY,
    request_id       text UNIQUE,
    property_address text        NOT NULL,
    office           text        NOT NULL,
    coordinator_id   text        NOT NULL,
    accepted_date    date        NOT NULL,
    closing_date     date        NOT NULL,
    status           smallint    NOT NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX transactions_status_idx ON transactions (status);
CREATE INDEX transactions_created_at_idx ON transactions (created_at DESC);

CREATE TABLE parties (
    transaction_id      uuid     NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    position     smallint NOT NULL,
    role         smallint NOT NULL,
    name         text     NOT NULL,
    email        text,
    organization text,
    PRIMARY KEY (transaction_id, position)
);

CREATE TABLE milestones (
    id           uuid PRIMARY KEY,
    transaction_id      uuid       NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    type         smallint   NOT NULL,
    title        text       NOT NULL,
    due_date     date       NOT NULL,
    owner_role   text       NOT NULL,
    status       smallint   NOT NULL,
    depends_on   smallint[] NOT NULL DEFAULT '{}',
    evidence     text,
    completed_at timestamptz,
    completed_by text,
    UNIQUE (transaction_id, type)
);

-- +goose Down
DROP TABLE milestones;
DROP TABLE parties;
DROP TABLE transactions;
