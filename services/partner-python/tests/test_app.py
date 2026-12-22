from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from brokerflow_contracts.common.ttypes import HealthState, NotFound, RequestContext
from brokerflow_contracts.partner import PartnerService
from brokerflow_contracts.partner.ttypes import AssignTaskRequest, PartnerType
from brokerflow_contracts.transaction import TransactionService
from brokerflow_contracts.transaction.ttypes import Transaction, TransactionStatus
from brokerflow_observability.testing import thrift_call
from partner_service.app import build_app

UNREACHABLE = "postgresql://nobody:nothing@127.0.0.1:1/none"
RC = RequestContext(requestId="req-1", userId="u-casey", role="coordinator")
TASK = AssignTaskRequest(
    transactionId="t-1",
    partnerType=PartnerType.ESCROW,
    title="Open escrow",
    company="Lone Star Title",
    slaHours=48,
)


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


def test_transactions_come_from_transaction_go_url(monkeypatch, serve):
    asked = []

    class TransactionGo:
        def getTransaction(self, rc, transaction_id):
            asked.append(transaction_id)
            raise NotFound(message="transaction t-1 not found")

    monkeypatch.setenv("TRANSACTION_GO_URL", serve(TransactionService.Processor(TransactionGo())))
    # Without a request id there is no earlier task to look for, so no database is needed.
    rc = RequestContext(requestId="", userId="u-casey", role="coordinator")
    with pytest.raises(NotFound):
        thrift_call(TestClient(build_app(None)), PartnerService.Client, "assignTask", rc, TASK)
    assert asked == ["t-1"]


def test_a_task_starts_at_the_current_time(store, partner_url):
    transaction = Transaction(
        id="t-1", propertyAddress="12 Harbour St", status=TransactionStatus.ACTIVE
    )
    client = TestClient(build_app(partner_url, read_transaction=lambda rc, id: transaction))
    task = thrift_call(client, PartnerService.Client, "assignTask", RC, TASK)
    age = datetime.now(UTC) - datetime.fromisoformat(task.createdAt)
    assert timedelta(0) <= age < timedelta(minutes=1)
