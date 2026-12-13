"""Testcontainers helpers for Python tests (dev dependency: import them in tests only).

Tests need a Docker-compatible API: Podman's machine locally, Docker in CI.
SKIP_CONTAINER_TESTS=true skips them instead; CI never sets it.
"""

import os
import sys
from collections.abc import Iterator
from contextlib import contextmanager

POSTGRES_IMAGE = "docker.io/library/postgres:16-alpine"

containers_disabled = os.environ.get("SKIP_CONTAINER_TESTS") == "true"

# Ryuk, Testcontainers' reaper, needs Docker's "bridge" network, which rootless Podman lacks.
# Each helper removes its container on exit, so the reaper is off unless set explicitly.
os.environ.setdefault("TESTCONTAINERS_RYUK_DISABLED", "true")

# On Windows the Docker SDK follows the Docker CLI context, which may name Docker Desktop's
# own pipe even when Docker Desktop is not running. Podman's machine and Docker Desktop both
# serve the standard docker_engine pipe, so use it unless DOCKER_HOST says otherwise.
if sys.platform == "win32":
    os.environ.setdefault("DOCKER_HOST", "npipe:////./pipe/docker_engine")


@contextmanager
def postgres_url() -> Iterator[str]:
    """Starts Postgres 16 (the stack's version) and yields a superuser URL for psycopg."""
    from testcontainers.community.postgres import PostgresContainer

    with PostgresContainer(
        POSTGRES_IMAGE, username="postgres", password="test", dbname="brokerflow", driver=None
    ) as container:
        yield container.get_connection_url()
