import uuid

import psycopg
import pytest

from brokerflow_observability import check_database, migrate, wait_for_database
from brokerflow_observability.containers import containers_disabled, postgres_url

UNREACHABLE = "postgresql://nobody:nothing@127.0.0.1:1/none"


def test_check_database_raises_when_unreachable():
    with pytest.raises(psycopg.OperationalError):
        check_database(UNREACHABLE)


def test_wait_for_database_gives_up_after_timeout():
    with pytest.raises(psycopg.OperationalError):
        wait_for_database(UNREACHABLE, timeout_seconds=0)


@pytest.fixture(scope="module")
def database_url():
    with postgres_url() as url:
        yield url


@pytest.mark.skipif(containers_disabled, reason="SKIP_CONTAINER_TESTS=true")
def test_migrate_applies_sql_files_once(tmp_path, database_url):
    url = database_url
    schema = f"platform_py_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(f"CREATE SCHEMA {schema}")
    scoped = f"{url}{'&' if '?' in url else '?'}options=-csearch_path%3D{schema}"
    try:
        (tmp_path / "0001_probe.sql").write_text("CREATE TABLE probe (id int);")
        migrate(scoped, tmp_path)
        migrate(scoped, tmp_path)  # idempotent: already applied
        check_database(scoped)
        with psycopg.connect(scoped) as conn:
            assert conn.execute("SELECT count(*) FROM probe").fetchone() == (0,)
    finally:
        with psycopg.connect(url, autocommit=True) as conn:
            conn.execute(f"DROP SCHEMA {schema} CASCADE")
