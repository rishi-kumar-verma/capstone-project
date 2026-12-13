import logging

import pytest
from starlette.testclient import TestClient

from brokerflow_contracts.common import HealthService
from brokerflow_contracts.common.ttypes import HealthState
from brokerflow_observability import create_app, env_int, env_str, health_status
from brokerflow_observability.db import _yoyo_url
from brokerflow_observability.log import JsonFormatter, request_id_var
from brokerflow_observability.testing import thrift_call
from brokerflow_observability.trace import start_tracing


def failing() -> None:
    raise RuntimeError("db unreachable")


def make_client(ready=None) -> TestClient:
    class Handler:
        def health(self):
            return health_status("probe", "test", ready)

    app = create_app("probe", "test", HealthService.Processor(Handler()), ready)
    return TestClient(app)


def test_thrift_round_trip():
    result = thrift_call(make_client(), HealthService.Client, "health")
    assert result.service == "probe"
    assert result.state == HealthState.OK


def test_health_down_when_not_ready():
    result = thrift_call(make_client(failing), HealthService.Client, "health")
    assert result.state == HealthState.DOWN
    assert result.checks["dependencies"] == "db unreachable"


@pytest.mark.parametrize(
    ("ready", "path", "status"),
    [(failing, "/healthz", 200), (None, "/readyz", 200), (failing, "/readyz", 503)],
)
def test_http_probes(ready, path, status):
    assert make_client(ready).get(path).status_code == status


def test_request_id_echoed_or_generated():
    client = make_client()
    assert client.get("/healthz", headers={"X-Request-Id": "abc"}).headers["x-request-id"] == "abc"
    assert len(client.get("/healthz").headers["x-request-id"]) == 16


def test_env_helpers(monkeypatch):
    monkeypatch.setenv("BF_STR", "x")
    monkeypatch.setenv("BF_INT", "42")
    monkeypatch.setenv("BF_BAD", "nope")
    assert env_str("BF_STR", "d") == "x"
    assert env_str("BF_MISSING", "d") == "d"
    assert env_int("BF_INT", 1) == 42
    assert env_int("BF_BAD", 1) == 1


def test_json_formatter_includes_request_id():
    token = request_id_var.set("r1")
    try:
        record = logging.LogRecord("x", logging.INFO, __file__, 1, "hello %s", ("w",), None)
        line = JsonFormatter("svc", "1.0").format(record)
    finally:
        request_id_var.reset(token)
    assert '"msg": "hello w"' in line
    assert '"request_id": "r1"' in line
    assert '"service": "svc"' in line


def test_yoyo_url_uses_psycopg_driver():
    assert _yoyo_url("postgresql://u:p@h/db") == "postgresql+psycopg://u:p@h/db"
    assert _yoyo_url("postgres://u:p@h/db") == "postgresql+psycopg://u:p@h/db"


def test_tracing_off_by_default(monkeypatch):
    monkeypatch.delenv("DD_TRACE_ENABLED", raising=False)
    assert start_tracing() is False
