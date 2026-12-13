from pathlib import Path

import psycopg
import pytest

from brokerflow_observability import migrate
from brokerflow_observability.containers import (
    containers_disabled,
    postgres_url,
    service_database_url,
)

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"

pytestmark = pytest.mark.skipif(containers_disabled, reason="SKIP_CONTAINER_TESTS=true")


@pytest.fixture(scope="module")
def partner_url():
    with postgres_url() as admin_url:
        url = service_database_url(admin_url, "partner")
        migrate(url, MIGRATIONS)
        yield url


@pytest.fixture
def database(partner_url):
    with psycopg.connect(partner_url, autocommit=True) as conn:
        yield conn


def test_creates_the_owned_records(database):
    rows = database.execute(
        "SELECT table_name FROM information_schema.tables"
        " WHERE table_schema = 'partner' AND table_name LIKE 'partner_%' ORDER BY table_name"
    ).fetchall()
    assert [r[0] for r in rows] == ["partner_status", "partner_tasks"]


def test_status_history_belongs_to_a_task(database):
    task = database.execute(
        "INSERT INTO partner_tasks (id, transaction_id, partner_type, title, due_at, sla_hours)"
        " VALUES (gen_random_uuid(), 't-1', 'escrow', 'Open escrow', now() + interval '2 days', 48)"
        " RETURNING id"
    ).fetchone()[0]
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
        database.execute(
            "INSERT INTO partner_tasks (id, transaction_id, partner_type, title, due_at, sla_hours)"
            " VALUES (gen_random_uuid(), 't-1', 'plumber', 'Fix sink', now(), 1)"
        )


def test_is_idempotent(partner_url):
    migrate(partner_url, MIGRATIONS)  # nothing left to apply
