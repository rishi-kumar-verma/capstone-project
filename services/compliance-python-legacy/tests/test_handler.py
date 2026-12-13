from starlette.testclient import TestClient

from brokerflow_contracts.common.ttypes import HealthState
from brokerflow_contracts.compliance import ComplianceService
from brokerflow_observability.testing import thrift_call
from compliance_documents.main import build_app


def test_health_round_trip():
    result = thrift_call(TestClient(build_app(None)), ComplianceService.Client, "health")
    assert result.service == "compliance-python-legacy"
    assert result.state == HealthState.OK


def test_reports_down_when_database_unreachable():
    app = build_app("postgresql://nobody:nothing@127.0.0.1:1/none")
    client = TestClient(app)
    result = thrift_call(client, ComplianceService.Client, "health")
    assert result.state == HealthState.DOWN
    assert client.get("/readyz").status_code == 503
    assert client.get("/healthz").status_code == 200
