"""The partner service's HTTP app: Thrift on POST /thrift, probes, and OpenAPI at /docs."""

from collections.abc import Callable
from datetime import UTC, datetime

from fastapi import FastAPI

from brokerflow_contracts.partner import PartnerService
from brokerflow_observability import check_database, create_app, env_str, start_telemetry
from partner_service import SERVICE_NAME
from partner_service.handler import Handler
from partner_service.store import Store
from partner_service.transactions import ReadTransaction, transaction_reader


def build_app(
    database_url: str | None,
    read_transaction: ReadTransaction | None = None,
    now: Callable[[], datetime] | None = None,
) -> FastAPI:
    """Build the ASGI app. Without a database URL the service always reports ready, but every
    task call fails. Transactions come from TRANSACTION_GO_URL and the time from the clock unless
    a test gives its own."""
    read_transaction = read_transaction or transaction_reader(
        env_str("TRANSACTION_GO_URL", "http://transaction-go:9101/thrift")
    )
    ready = (lambda: check_database(database_url)) if database_url else None
    handler = Handler(
        Store(database_url), read_transaction, now or (lambda: datetime.now(UTC)), ready
    )
    version = env_str("SERVICE_VERSION", "dev")
    app = create_app(SERVICE_NAME, version, PartnerService.Processor(handler), ready)
    start_telemetry(app, SERVICE_NAME, version)  # no-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set
    return app
