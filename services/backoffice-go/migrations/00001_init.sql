-- +goose Up
-- Agent record (SRS 1.4: agent onboarding and license tracking). Offices and reports come later.
CREATE TABLE agents (
    id                 uuid PRIMARY KEY,
    full_name          text        NOT NULL,
    email              text        NOT NULL UNIQUE,
    office             text        NOT NULL,
    license_number     text,
    license_state      text,
    license_expires_on date,
    status             text        NOT NULL DEFAULT 'onboarding',
    created_at         timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE agents;
