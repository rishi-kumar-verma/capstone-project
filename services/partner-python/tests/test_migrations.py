from pathlib import Path

import psycopg
import pytest

from brokerflow_observability import migrate
from brokerflow_observability.audit import OUTBOX_SCHEMA

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"

INSERT_TASK = (
    "INSERT INTO partner_tasks"
    " (id, transaction_id, address, partner_type, title, company, due_at, sla_hours, request_id)"
    " VALUES (gen_random_uuid(), 't-1', '12 Harbour St', %s, 'Open escrow', 'Lone Star Title',"
    " now() + interval '2 days', 48, %s) RETURNING id, status"
)


def test_creates_the_owned_records(database):
    rows = database.execute(
        "SELECT table_name FROM information_schema.tables"
        " WHERE table_schema = 'partner' AND table_name LIKE 'partner_%' ORDER BY table_name"
    ).fetchall()
    assert [r[0] for r in rows] == ["partner_status", "partner_tasks"]


def test_status_history_belongs_to_a_task(database):
    task, status = database.execute(INSERT_TASK, ("escrow", None)).fetchone()
    assert status == "assigned"
    database.execute(
        "INSERT INTO partner_status (task_id, status, recorded_by)"
        " VALUES (%s, 'assigned', 'u-casey')",
        (task,),
    )
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        database.execute(
            "INSERT INTO partner_status (task_id, status, recorded_by)"
            " VALUES (gen_random_uuid(), 'assigned', 'u-casey')"
        )


def test_rejects_unknown_partner_types(database):
    with pytest.raises(psycopg.errors.CheckViolation):
        database.execute(INSERT_TASK, ("plumber", None))


def test_a_task_accepts_the_statuses_of_its_history_only(database):
    task, _ = database.execute(INSERT_TASK, ("escrow", None)).fetchone()
    for status in ("in_progress", "blocked", "escalated", "done", "assigned"):
        database.execute("UPDATE partner_tasks SET status = %s WHERE id = %s", (status, task))
    with pytest.raises(psycopg.errors.CheckViolation):
        database.execute("UPDATE partner_tasks SET status = 'lost' WHERE id = %s", (task,))


def test_a_request_id_makes_one_task(database):
    database.execute(INSERT_TASK, ("escrow", "req-migrations"))
    with pytest.raises(psycopg.errors.UniqueViolation):
        database.execute(INSERT_TASK, ("title", "req-migrations"))


def test_the_outbox_is_the_kits():
    assert OUTBOX_SCHEMA in (MIGRATIONS / "0003_partner_tasks.sql").read_text(encoding="utf-8")


def test_is_idempotent(partner_url):
    migrate(partner_url, MIGRATIONS)  # nothing left to apply
