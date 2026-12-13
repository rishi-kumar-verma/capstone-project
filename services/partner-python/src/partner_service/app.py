"""The partner service's HTTP app: Thrift on POST /thrift, probes, and OpenAPI at /docs."""

from fastapi import FastAPI

from brokerflow_contracts.partner import PartnerService
from brokerflow_observability import check_database, create_app, env_str, start_telemetry
from partner_service import SERVICE_NAME
from partner_service.handler import Handler


def build_app(database_url: str | None) -> FastAPI:
    """Build the ASGI app. Without a database URL the service always reports ready."""
    ready = (lambda: check_database(database_url)) if database_url else None
    processor = PartnerService.Processor(Handler(ready))
    version = env_str("SERVICE_VERSION", "dev")
    app = create_app(SERVICE_NAME, version, processor, ready)
    start_telemetry(app, SERVICE_NAME, version)  # no-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set
    return app
