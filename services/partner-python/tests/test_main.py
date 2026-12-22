import threading
from datetime import UTC, datetime

import pytest

from brokerflow_contracts.compliance import ComplianceService
from brokerflow_observability.audit import Event
from partner_service import main as entry

DATABASE_URL = "postgresql://nobody@127.0.0.1:1/none"
EVENT = Event(
    event_id="00000000-0000-4000-8000-000000000001",
    occurred_at=datetime(2027, 1, 5, 10, 0, tzinfo=UTC),
    source="partner-python",
    actor_id="u-casey",
    action="partner.assign",
    resource_type="transaction",
    resource_id="t-1",
)


class OneEventOutbox:
    """Holds one event until it is sent."""

    def __init__(self, database_url):
        assert database_url == DATABASE_URL
        self.events = [EVENT]

    def claim(self, limit, fn):
        sent = fn(self.events).sent if self.events else []
        self.events = [e for e in self.events if e.event_id not in sent]
        return len(sent)

    def counts(self):
        return len(self.events), 0


class ComplianceNode:
    """compliance-node's side of the audit trail."""

    def __init__(self):
        self.received = threading.Event()
        self.batches = []

    def recordAuditEvents(self, rc, events):
        self.batches.append((rc.userId, [e.eventId for e in events]))
        self.received.set()


@pytest.fixture(autouse=True)
def compliance_node(monkeypatch, serve):
    node = ComplianceNode()
    monkeypatch.setenv("COMPLIANCE_NODE_URL", serve(ComplianceService.Processor(node)))
    return node


@pytest.fixture
def uvicorn_options(monkeypatch):
    """Runs main() without a database or a server; returns what uvicorn.run was given."""
    options = {}
    monkeypatch.setattr(entry, "configure_logging", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "wait_for_database", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "migrate", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "PostgresOutbox", OneEventOutbox)
    monkeypatch.setattr(entry, "build_app", lambda database_url: "app")
    monkeypatch.setattr(entry.uvicorn, "run", lambda app, **kwargs: options.update(kwargs))
    monkeypatch.setenv("DATABASE_URL", DATABASE_URL)
    return options


def test_listens_on_host_when_set(monkeypatch, uvicorn_options):
    monkeypatch.setenv("HOST", "127.0.0.1")
    entry.main()
    assert uvicorn_options["host"] == "127.0.0.1"


def test_listens_on_every_interface_without_host(monkeypatch, uvicorn_options):
    monkeypatch.delenv("HOST", raising=False)
    entry.main()
    assert uvicorn_options["host"] == "0.0.0.0"  # noqa: S104 -- the expected default


def test_audit_events_go_to_compliance_node_while_the_server_runs(
    monkeypatch, uvicorn_options, compliance_node
):
    received_while_serving = []

    def serve_until_the_event_arrives(app, **kwargs):
        received_while_serving.append(compliance_node.received.wait(10))

    monkeypatch.setattr(entry.uvicorn, "run", serve_until_the_event_arrives)
    entry.main()
    assert received_while_serving == [True]
    assert compliance_node.batches == [("partner-python", [EVENT.event_id])]


def test_the_relay_stops_with_the_server(uvicorn_options):
    entry.main()
    for thread in threading.enumerate():
        if thread.name == "audit-relay":
            thread.join(5)
            assert not thread.is_alive()
