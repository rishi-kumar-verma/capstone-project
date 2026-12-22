"""Entrypoint: migrate the schema, start handing over audit events, then serve the partner app with
uvicorn."""

import os
from pathlib import Path

import uvicorn

from brokerflow_observability import (
    configure_logging,
    env_int,
    env_str,
    migrate,
    wait_for_database,
)
from brokerflow_observability.audit import PostgresOutbox, Relay, ThriftSender
from partner_service import SERVICE_NAME
from partner_service.app import build_app

DEFAULT_MIGRATIONS = Path(__file__).resolve().parents[2] / "migrations"


def main() -> None:
    configure_logging(SERVICE_NAME, env_str("SERVICE_VERSION", "dev"))
    database_url = os.environ["DATABASE_URL"]
    wait_for_database(database_url)
    migrate(database_url, Path(env_str("MIGRATIONS_DIR", str(DEFAULT_MIGRATIONS))))
    app = build_app(database_url)
    # Audit events wait in the outbox until compliance-node has them (ADR-009), so this service
    # stays ready while compliance-node is down.
    compliance_url = env_str("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift")
    sender = ThriftSender(compliance_url, SERVICE_NAME)
    stop_relay = Relay(PostgresOutbox(database_url), sender).start()
    uvicorn.run(
        app,
        # HOST limits the server to one address (127.0.0.1 when running without containers).
        host=env_str("HOST", "0.0.0.0"),  # noqa: S104 -- default inside its container; compose publishes no host port
        port=env_int("PORT", 9103),
        log_config=None,
        access_log=False,
    )
    stop_relay.set()


if __name__ == "__main__":
    main()
