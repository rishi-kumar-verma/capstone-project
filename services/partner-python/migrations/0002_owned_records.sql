-- Owned records of Partner Coordination (requirements doc): PartnerTask and its status history.
-- Replaces the first pass's partner_tasks table, which never held data.
DROP TABLE partner_tasks;

CREATE TABLE partner_tasks (
    id             uuid PRIMARY KEY,
    transaction_id text        NOT NULL,
    partner_type   text        NOT NULL
        CHECK (partner_type IN ('escrow', 'title', 'mortgage', 'inspection', 'appraisal')),
    title          text        NOT NULL,
    due_at         timestamptz NOT NULL,
    sla_hours      int         NOT NULL,
    assignee       text,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE partner_status (
    id          bigserial PRIMARY KEY,
    task_id     uuid        NOT NULL REFERENCES partner_tasks (id),
    status      text        NOT NULL
        CHECK (status IN ('assigned', 'in_progress', 'blocked', 'done', 'escalated')),
    note        text,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    recorded_by text        NOT NULL
);
CREATE INDEX partner_status_task ON partner_status (task_id, recorded_at);
