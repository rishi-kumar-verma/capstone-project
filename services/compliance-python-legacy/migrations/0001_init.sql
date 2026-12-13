-- Document record (SRS 2.2): compliance-controlled file metadata.
CREATE TABLE documents (
    id            uuid PRIMARY KEY,
    transaction_id       uuid        NOT NULL,
    type          text        NOT NULL,
    version       integer     NOT NULL DEFAULT 1,
    signer        text,
    review_status text        NOT NULL DEFAULT 'pending',
    checksum      text,
    storage_ref   text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (transaction_id, type, version)
);
