import io
import json
import logging

import pytest
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from starlette.testclient import TestClient

from brokerflow_contracts.common import HealthService
from brokerflow_observability import create_app, health_status
from brokerflow_observability.log import JsonFormatter
from brokerflow_observability.telemetry import start_telemetry, telemetry_enabled
from brokerflow_observability.testing import thrift_call


def test_disabled_without_an_endpoint(monkeypatch):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_ENDPOINT", raising=False)
    assert telemetry_enabled() is False
    app = create_app("probe", "test", HealthService.Processor(None))
    assert start_telemetry(app, "probe", "test") is None


@pytest.fixture
def captured_logs():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonFormatter("probe", "test"))
    logger = logging.getLogger("probe")
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    yield logger, stream
    logger.removeHandler(handler)


def test_server_span_and_trace_ids_in_logs(captured_logs, monkeypatch):
    monkeypatch.setenv("APP_ENV", "test")
    logger, stream = captured_logs

    class Handler:
        def health(self):
            logger.info("checking dependencies")
            return health_status("probe", "1.2.3", None)

    app = create_app("probe", "1.2.3", HealthService.Processor(Handler()))
    exporter = InMemorySpanExporter()
    telemetry = start_telemetry(app, "probe", "1.2.3", span_exporter=exporter)
    assert telemetry is not None
    try:
        client = TestClient(app, headers={"X-Correlation-Id": "corr-9"})
        assert thrift_call(client, HealthService.Client, "health").version == "1.2.3"
        client.get("/healthz")  # probes are not traced
    finally:
        telemetry.shutdown()

    spans = exporter.get_finished_spans()
    server = [s for s in spans if s.kind.name == "SERVER"]
    assert [s.name for s in server] == ["POST /thrift"]
    span = server[0]
    assert span.attributes["brokerflow.correlation_id"] == "corr-9"
    assert span.resource.attributes["service.name"] == "probe"
    assert span.resource.attributes["service.version"] == "1.2.3"
    assert span.resource.attributes["deployment.environment"] == "test"

    lines = [json.loads(line) for line in stream.getvalue().splitlines()]
    inside = next(line for line in lines if line["msg"] == "checking dependencies")
    assert inside["trace_id"] == format(span.context.trace_id, "032x")
    assert inside["correlation_id"] == "corr-9"
    assert "span_id" in inside


def test_otel_service_name_wins(monkeypatch):
    monkeypatch.setenv("OTEL_SERVICE_NAME", "renamed")
    app = create_app("probe", "test", HealthService.Processor(None))
    exporter = InMemorySpanExporter()
    telemetry = start_telemetry(app, "probe", "test", span_exporter=exporter)
    try:
        TestClient(app, raise_server_exceptions=False).post("/thrift", content=b"")
    finally:
        telemetry.shutdown()
    assert exporter.get_finished_spans()[0].resource.attributes["service.name"] == "renamed"


def test_logs_outside_a_span_have_no_trace_fields():
    record = logging.LogRecord("x", logging.INFO, __file__, 1, "plain", (), None)
    line = json.loads(JsonFormatter("svc", "1.0").format(record))
    assert "trace_id" not in line
    assert line["service"] == "svc"
    assert line["env"]


def test_otlp_export_starts_with_an_endpoint(monkeypatch):
    # Nothing listens there: exports fail quietly in the background, and shutdown still returns.
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:1")
    app = create_app("probe", "test", HealthService.Processor(None))
    telemetry = start_telemetry(app, "probe", "test")
    assert telemetry is not None
    telemetry.shutdown()


def test_configure_logging_writes_json_to_stdout(capsys, monkeypatch):
    from brokerflow_observability import configure_logging

    monkeypatch.setenv("LOG_LEVEL", "info")
    configure_logging("probe", "test")
    logging.getLogger("probe.stdout").info("hello")
    line = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert line["msg"] == "hello"
    assert line["service"] == "probe"
