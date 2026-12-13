"""Entrypoint: migrate the schema, then serve ComplianceService (Thrift over HTTP) with uvicorn."""

import os
from pathlib import Path

import uvicorn

from brokerflow_contracts.compliance import ComplianceService
from brokerflow_observability import (
    check_database,
    configure_logging,
    create_app,
    env_int,
    env_str,
    migrate,
    start_telemetry,
    wait_for_database,
)
from compliance_documents import SERVICE_NAME
from compliance_documents.handler import Handler

DEFAULT_MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"


def build_app(database_url: str | None):
    """Build the ASGI app. Without a database URL the service always reports ready."""
    ready = (lambda: check_database(database_url)) if database_url else None
    processor = ComplianceService.Processor(Handler(ready))
    version = env_str("SERVICE_VERSION", "dev")
    app = create_app(SERVICE_NAME, version, processor, ready)
    start_telemetry(app, SERVICE_NAME, version)  # no-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set
    return app


def main() -> None:
    configure_logging(SERVICE_NAME, env_str("SERVICE_VERSION", "dev"))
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
