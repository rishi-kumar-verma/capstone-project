"""Entrypoint: migrate the schema, then serve ComplianceService (Thrift over HTTP) with uvicorn."""

from brokerflow_observability import start_tracing

start_tracing()  # must run before the web stack is imported

import os  # noqa: E402
from pathlib import Path  # noqa: E402

import uvicorn  # noqa: E402

from brokerflow_contracts.compliance import ComplianceService  # noqa: E402
from brokerflow_observability import (  # noqa: E402
    check_database,
    configure_logging,
    create_app,
    env_int,
    env_str,
    migrate,
    wait_for_database,
)
from compliance_documents import SERVICE_NAME  # noqa: E402
from compliance_documents.handler import Handler  # noqa: E402

DEFAULT_MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"


def build_app(database_url: str | None):
    """Build the ASGI app. Without a database URL the service always reports ready."""
    ready = (lambda: check_database(database_url)) if database_url else None
    processor = ComplianceService.Processor(Handler(ready))
    return create_app(SERVICE_NAME, env_str("DD_VERSION", "dev"), processor, ready)


def main() -> None:
    configure_logging(SERVICE_NAME, env_str("DD_VERSION", "dev"))
    database_url = os.environ["DATABASE_URL"]
    wait_for_database(database_url)
    migrate(database_url, Path(env_str("MIGRATIONS_DIR", str(DEFAULT_MIGRATIONS))))
    uvicorn.run(
        build_app(database_url),
        host="0.0.0.0",
        port=env_int("PORT", 9102),
        log_config=None,
        access_log=False,
    )


if __name__ == "__main__":
    main()
