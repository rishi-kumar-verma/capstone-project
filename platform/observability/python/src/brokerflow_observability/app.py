import logging
import secrets
import time
from collections.abc import Callable

from fastapi import FastAPI
from opentelemetry import trace
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route
from thrift.protocol import TBinaryProtocol
from thrift.transport import TTransport

from brokerflow_contracts.common.ttypes import HealthState, HealthStatus
from brokerflow_observability.log import correlation_id_var, request_id_var

ReadyCheck = Callable[[], None]
log = logging.getLogger("brokerflow.http")


def health_status(name: str, version: str, ready: ReadyCheck | None) -> HealthStatus:
    """Build the HealthStatus every service returns from its Thrift health() call."""
    status = HealthStatus(service=name, version=version, state=HealthState.OK, checks={})
    if ready is None:
        return status
    try:
        ready()
        status.checks["dependencies"] = "ok"
    except Exception as exc:  # noqa: BLE001 - any failure means not ready
        status.state = HealthState.DOWN
        status.checks["dependencies"] = str(exc)
    return status


class RequestIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("x-request-id") or secrets.token_hex(8)
        correlation_id = request.headers.get("x-correlation-id", "")
        token = request_id_var.set(request_id)
        correlation_token = correlation_id_var.set(correlation_id)
        if correlation_id:
            trace.get_current_span().set_attribute("brokerflow.correlation_id", correlation_id)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
            correlation_id_var.reset(correlation_token)
        response.headers["X-Request-Id"] = request_id
        if request.url.path != "/healthz":
            log.info(
                "request %s %s %.1fms",
                request.method,
                request.url.path,
                (time.perf_counter() - start) * 1000,
            )
        return response


def create_app(name: str, version: str, processor, ready: ReadyCheck | None = None) -> FastAPI:
    """HTTP surface of every service (FastAPI): POST /thrift, GET /healthz, GET /readyz."""

    def process(body: bytes) -> bytes:
        in_buffer = TTransport.TMemoryBuffer(body)
        out_buffer = TTransport.TMemoryBuffer()
        processor.process(
            TBinaryProtocol.TBinaryProtocol(in_buffer),
            TBinaryProtocol.TBinaryProtocol(out_buffer),
        )
        return out_buffer.getvalue()

    async def thrift_endpoint(request: Request) -> Response:
        body = await request.body()
        result = await run_in_threadpool(process, body)
        return Response(result, media_type="application/x-thrift")

    async def healthz(_: Request) -> JSONResponse:
        return JSONResponse({"status": "ok"})

    async def readyz(_: Request) -> JSONResponse:
        if ready is not None:
            try:
                await run_in_threadpool(ready)
            except Exception as exc:  # noqa: BLE001
                return JSONResponse({"status": "unavailable", "error": str(exc)}, status_code=503)
        return JSONResponse({"status": "ready"})

    # Internal Thrift services: no OpenAPI docs.
    app = FastAPI(
        title=name,
        version=version,
        openapi_url=None,
        docs_url=None,
        redoc_url=None,
        routes=[
            Route("/thrift", thrift_endpoint, methods=["POST"]),
            Route("/healthz", healthz, methods=["GET"]),
            Route("/readyz", readyz, methods=["GET"]),
        ],
    )
    app.add_middleware(RequestIdMiddleware)
    return app
