import socket
import threading
from pathlib import Path

import psycopg
import pytest
import uvicorn

from brokerflow_observability import create_app, migrate
from brokerflow_observability.containers import (
    containers_disabled,
    postgres_url,
    service_database_url,
)
from partner_service.store import Store

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


@pytest.fixture(scope="session")
def admin_url():
    """A superuser URL for the one Postgres container that every test file shares."""
    if containers_disabled:
        pytest.skip("SKIP_CONTAINER_TESTS=true")
    with postgres_url() as url:
        yield url


@pytest.fixture(scope="session")
def partner_url(admin_url):
    """A migrated partner schema in the shared container."""
    url = service_database_url(admin_url, "partner")
    migrate(url, MIGRATIONS)
    return url


@pytest.fixture
def database(partner_url):
    """A connection of the test's own, to look at what was saved."""
    with psycopg.connect(partner_url, autocommit=True) as conn:
        yield conn


@pytest.fixture
def store(partner_url, database):
    """The real store, with no tasks in it yet."""
    database.execute("TRUNCATE partner_tasks, partner_status, audit_outbox")
    return Store(partner_url)


@pytest.fixture
def serve():
    """serve(processor) answers Thrift over HTTP as another service would, and returns its URL."""
    running = []

    def start(processor) -> str:
        listener = socket.create_server(("127.0.0.1", 0))  # calls queue here until it is up
        app = create_app("other-service", "test", processor)
        server = uvicorn.Server(uvicorn.Config(app, log_config=None))
        thread = threading.Thread(target=server.run, args=([listener],), daemon=True)
        thread.start()
        running.append((server, thread))
        return f"http://127.0.0.1:{listener.getsockname()[1]}/thrift"

    yield start
    for server, thread in running:
        server.should_exit = True
        thread.join(10)
