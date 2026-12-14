from fastapi.testclient import TestClient

from brokerflow_contracts.common.ttypes import HealthState
from brokerflow_contracts.partner import PartnerService
from brokerflow_observability.testing import thrift_call
from partner_service.app import build_app

UNREACHABLE = "postgresql://nobody:nothing@127.0.0.1:1/none"


def test_health_round_trip():
    result = thrift_call(TestClient(build_app(None)), PartnerService.Client, "health")
    assert result.service == "partner-python"
    assert result.state == HealthState.OK


def test_probes():
    client = TestClient(build_app(None))
    assert client.get("/healthz").json() == {"status": "ok"}
    assert client.get("/readyz").json() == {"status": "ready"}


def test_reports_down_when_database_unreachable():
    client = TestClient(build_app(UNREACHABLE))
    result = thrift_call(client, PartnerService.Client, "health")
    assert result.state == HealthState.DOWN
    assert client.get("/readyz").status_code == 503
    assert client.get("/readyz").json()["status"] == "unavailable"
    assert client.get("/healthz").status_code == 200


def test_openapi_documents_the_rest_surface():
    client = TestClient(build_app(None))
    spec = client.get("/openapi.json").json()
    assert spec["info"]["title"] == "partner-python"
    assert {"/healthz", "/readyz"} <= set(spec["paths"])
    assert "/thrift" not in spec["paths"]  # binary Thrift, not REST
    assert client.get("/docs").status_code == 200
