-- Up Migration
-- Documents, the compliance checklist, signatures and reviews (ADR-011).
-- The first migration made documents, checklists and reviews before their design, and nothing ever wrote to them.
DROP TABLE reviews;
DROP TABLE checklists;
DROP TABLE documents;

-- One row per uploaded version, never updated. The bytes are in MinIO under object_key.
CREATE TABLE documents (
    id             uuid        PRIMARY KEY,
    transaction_id uuid        NOT NULL,
    item           text        NOT NULL CHECK (item IN ('purchase_agreement', 'seller_disclosure', 'inspection_report',
                                                        'appraisal_report', 'loan_approval', 'closing_disclosure')),
    version        int         NOT NULL CHECK (version >= 1),
    file_name      text        NOT NULL,
    content_type   text        NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg')),
    size_bytes     int         NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
    sha256         text        NOT NULL,
    object_key     text        NOT NULL UNIQUE,
    uploaded_by    text        NOT NULL,
    uploaded_at    timestamptz NOT NULL,
    UNIQUE (transaction_id, item, version)
);

-- One row per transaction, once its checklist is generated. The last three columns are worked out by the rules and
-- stored, so that the reviewer's list can filter and page.
CREATE TABLE checklists (
    transaction_id uuid        PRIMARY KEY,
    address        text        NOT NULL,
    closing_date   date        NOT NULL,
    generated_by   text        NOT NULL,
    generated_at   timestamptz NOT NULL,
    approved_by    text,
    approved_at    timestamptz,
    state          text        NOT NULL CHECK (state IN ('approved', 'ready_to_approve', 'needs_review', 'waiting')),
    ready_items    int         NOT NULL,
    accepted_items int         NOT NULL,
    CHECK ((state = 'approved') = (approved_by IS NOT NULL)),
    CHECK ((state = 'approved') = (approved_at IS NOT NULL))
);
CREATE INDEX checklists_review ON checklists (state, closing_date);

-- A document sent for signature, and who signs it.
CREATE TABLE envelopes (
    id          uuid        PRIMARY KEY,
    document_id uuid        NOT NULL UNIQUE REFERENCES documents (id),
    sent_by     text        NOT NULL,
    sent_at     timestamptz NOT NULL
);

CREATE TABLE signers (
    id          uuid PRIMARY KEY,
    envelope_id uuid NOT NULL REFERENCES envelopes (id),
    position    int  NOT NULL,
    role        text NOT NULL CHECK (role IN ('buyer', 'seller')),
    name        text NOT NULL,
    signed_at   timestamptz,
    recorded_by text,
    UNIQUE (envelope_id, position),
    CHECK ((signed_at IS NULL) = (recorded_by IS NULL))
);

-- One row per decision, never updated: the latest counts. Decisions are inserted under the transaction's lock, so seq is
-- the order they were made in, which a clock can't promise: two can share a millisecond, and a clock can be set back.
CREATE TABLE reviews (
    id          uuid        PRIMARY KEY,
    seq         bigint      GENERATED ALWAYS AS IDENTITY,
    document_id uuid        NOT NULL REFERENCES documents (id),
    decision    text        NOT NULL CHECK (decision IN ('accepted', 'rejected')),
    reason      text,
    reviewer_id text        NOT NULL,
    decided_at  timestamptz NOT NULL,
    CHECK ((decision = 'rejected') = (reason IS NOT NULL))
);
CREATE INDEX reviews_latest ON reviews (document_id, seq DESC);

-- Down Migration
DROP TABLE reviews;
DROP TABLE signers;
DROP TABLE envelopes;
DROP TABLE checklists;
DROP TABLE documents;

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
