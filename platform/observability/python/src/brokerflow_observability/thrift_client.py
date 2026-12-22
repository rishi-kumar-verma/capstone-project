"""Calls to other services' Thrift endpoints (POST /thrift): a timeout, tracing, and the request and
correlation ids passed on. The same contract as the Go kit's ThriftCaller."""

from opentelemetry import propagate, trace
from thrift.protocol import TBinaryProtocol
from thrift.Thrift import TException
from thrift.transport import THttpClient

from brokerflow_contracts.common.ttypes import Unavailable
from brokerflow_observability.log import correlation_id_var, request_id_var

_tracer = trace.get_tracer("brokerflow.thrift_client")


class ThriftCaller:
    """Calls one service. client_cls is the generated Client of the service's Thrift interface."""

    def __init__(self, url: str, client_cls, timeout_seconds: float) -> None:
        self._url = url
        self._client_cls = client_cls
        self._timeout_ms = int(timeout_seconds * 1000)

    def call(self, method: str, *args):
        """Calls method on a fresh connection (a transport buffers its request, so one per call).
        Declared exceptions and transport errors propagate as they are; see dependency_error."""
        headers: dict[str, str] = {}
        if request_id := request_id_var.get():
            headers["X-Request-Id"] = request_id
        if correlation_id := correlation_id_var.get():
            headers["X-Correlation-Id"] = correlation_id
        transport = THttpClient.THttpClient(self._url)
        transport.setTimeout(self._timeout_ms)
        failure: Exception | None = None
        try:
            with _tracer.start_as_current_span(
                f"thrift {method}", kind=trace.SpanKind.CLIENT
            ) as span:
                try:
                    propagate.inject(headers)
                    transport.setCustomHeaders(headers)
                    client = self._client_cls(TBinaryProtocol.TBinaryProtocol(transport))
                    return getattr(client, method)(*args)
                except Exception as exc:  # noqa: BLE001 - re-raised below
                    span.record_exception(exc)
                    span.set_status(trace.StatusCode.ERROR)
                    failure = exc
        finally:
            # A transport that never reached the network has nothing to close, and closing it
            # would hide the error that stopped the call.
            if transport.isOpen():
                transport.close()
        # Raised outside the span's context manager: contextlib sets __traceback__ on what passes
        # through it, and the generated exceptions are immutable.
        raise failure


def dependency_error(dependency: str, error: Exception) -> Exception:
    """What a service answers when its call to another service fails (ADR-010). A declared
    exception (NotFound, Conflict, ...) is passed on as it is; anything else (a timeout, a refused
    connection, the other service's internal error) becomes common.Unavailable naming the
    dependency."""
    if isinstance(error, TException) and type(error).__module__.startswith("brokerflow_contracts."):
        return error
    return Unavailable(message=f"{dependency} did not answer", dependency=dependency)
