from pathlib import Path

import psycopg
from yoyo import get_backend, read_migrations


def _yoyo_url(database_url: str) -> str:
    for prefix in ("postgresql://", "postgres://"):
        if database_url.startswith(prefix):
            return "postgresql+psycopg://" + database_url[len(prefix) :]
    return database_url


def migrate(database_url: str, migrations_dir: Path) -> None:
    """Apply plain-SQL yoyo migrations (the role's default search_path selects the schema)."""
    backend = get_backend(_yoyo_url(database_url))
    migrations = read_migrations(str(migrations_dir))
    with backend.lock():
        backend.apply_migrations(backend.to_apply(migrations))


def check_database(database_url: str) -> None:
    """Raise if the database is unreachable."""
    with psycopg.connect(database_url, connect_timeout=2) as conn:
        conn.execute("SELECT 1")


def wait_for_database(database_url: str, timeout_seconds: float = 60.0) -> None:
    """Retry until the database answers (containers start in any order)."""
    import time

    deadline = time.monotonic() + timeout_seconds
    while True:
        try:
            check_database(database_url)
            return
        except psycopg.OperationalError:
            if time.monotonic() > deadline:
                raise
            time.sleep(1)
