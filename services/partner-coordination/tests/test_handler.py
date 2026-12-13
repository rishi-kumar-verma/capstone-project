from starlette.testclient import TestClient

from brokerflow_contracts.common.ttypes import HealthState
from brokerflow_contracts.partner import PartnerService
from brokerflow_platform.testing import thrift_call
from partner_coordination.main import build_app


def test_health_round_trip():
    result = thrift_call(TestClient(build_app(None)), PartnerService.Client, "health")
    assert result.service == "partner-coordination"
    assert result.state == HealthState.OK


def test_reports_down_when_database_unreachable():
    app = build_app("postgresql://nobody:nothing@127.0.0.1:1/none")
    client = TestClient(app)
    result = thrift_call(client, PartnerService.Client, "health")
    assert result.state == HealthState.DOWN
    assert client.get("/readyz").status_code == 503
    assert client.get("/healthz").status_code == 200
