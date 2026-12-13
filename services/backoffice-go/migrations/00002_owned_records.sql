-- +goose Up
-- Owned records of Agent & Office Operations (requirements doc): Office, Team, Agent, License.
-- Replaces the first pass's agents table, which never held data.
DROP TABLE agents;

CREATE TABLE offices (
    id     uuid PRIMARY KEY,
    name   text NOT NULL UNIQUE,
    region text NOT NULL
);

CREATE TABLE teams (
    id        uuid PRIMARY KEY,
    office_id uuid NOT NULL REFERENCES offices (id),
    name      text NOT NULL,
    UNIQUE (office_id, name)
);

CREATE TABLE agents (
    id         uuid PRIMARY KEY,
    email      text        NOT NULL UNIQUE,
    full_name  text        NOT NULL,
    office_id  uuid REFERENCES offices (id),
    team_id    uuid REFERENCES teams (id),
    status     text        NOT NULL CHECK (status IN ('onboarding', 'active', 'suspended', 'departed')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE licenses (
    id           uuid PRIMARY KEY,
    agent_id     uuid NOT NULL REFERENCES agents (id),
    state        text NOT NULL,
    number       text NOT NULL,
    expires_on   date NOT NULL,
    verification text NOT NULL CHECK (verification IN ('pending', 'verified', 'rejected')),
    UNIQUE (state, number)
);

-- +goose Down
DROP TABLE licenses;
DROP TABLE agents;
DROP TABLE teams;
DROP TABLE offices;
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
