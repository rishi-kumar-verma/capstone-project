import logging
import threading
import uuid
from datetime import UTC, datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
import pytest
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from thrift.protocol import TBinaryProtocol
from thrift.transport import TTransport

from brokerflow_contracts.common.ttypes import FieldError, RequestContext, ValidationError
from brokerflow_contracts.compliance import ComplianceService
from brokerflow_contracts.compliance.ttypes import AuditOutcome
from brokerflow_observability import audit
from brokerflow_observability.audit import (
    OUTBOX_SCHEMA,
    Event,
    PostgresOutbox,
    Rejected,
    Relay,
    Result,
    ThriftSender,
    new_event,
    record,
)
from brokerflow_observability.containers import (
    containers_disabled,
    postgres_url,
    service_database_url,
)

BASE = datetime(2027, 1, 5, 10, 0, 0, 123456, tzinfo=UTC)


def sample(i: int, **changes) -> Event:
    fields = {
        "event_id": f"00000000-0000-4000-8000-{i:012d}",
        "occurred_at": BASE + timedelta(seconds=i),
        "source": "partner-python",
        "actor_id": "u-coordinator",
        "role": "coordinator",
        "action": "partner.assign",
        "resource_type": "transaction",
        "resource_id": "t-1",
        "details": {"task": "Appraisal"},
        "request_id": "req-1",
        "correlation_id": "corr-1",
        "trace_id": "0af7651916cd43dd8448eb211c80319c",
    }
    return Event(**{**fields, **changes})


# --- new_event ---------------------------------------------------------------------------------


def test_new_event_completes_the_change_with_the_caller_and_the_trace():
    rc = RequestContext(requestId="req-9", userId="u-1", role="admin", correlationId="corr-9")
    now = datetime(2027, 1, 5, 12, 0, tzinfo=timezone(timedelta(hours=2)))
    with TracerProvider().get_tracer("t").start_as_current_span("s") as span:
        event = new_event(
            rc,
            now,
            source="partner-python",
            action="partner.assign",
            resource_type="transaction",
            resource_id="t-1",
            details={"task": "Appraisal"},
        )
    assert uuid.UUID(event.event_id)
    assert event.occurred_at == now
    assert event.occurred_at.utcoffset() == timedelta(0)
    assert (event.actor_id, event.role, event.outcome) == ("u-1", "admin", "success")
    assert (event.request_id, event.correlation_id) == ("req-9", "corr-9")
    assert event.trace_id == format(span.get_span_context().trace_id, "032x")


def test_new_event_without_a_caller_or_span():
    event = new_event(
        None,
        BASE,
        source="s",
        action="partner.assign",
        resource_type="transaction",
        resource_id="t-1",
        details={},
    )
    assert event.actor_id == "unknown"
    assert event.role == event.request_id == event.correlation_id == event.trace_id == ""


# --- the relay, with a fake outbox and sender --------------------------------------------------

DOWN = ConnectionError("compliance-node unreachable")


class FakeOutbox:
    """Keeps events in memory and applies Results like PostgresOutbox."""

    def __init__(self, n: int, bad: set[int] = frozenset()):
        self.pending = [
            sample(i, action="partner.bad" if i in bad else "partner.assign") for i in range(n)
        ]
        self.failed: dict[str, str] = {}
        self.claim_errors: list[Exception] = []

    def claim(self, limit, fn):
        if self.claim_errors:
            raise self.claim_errors.pop(0)
        batch = self.pending[:limit]
        if not batch:
            return 0
        result = fn(list(batch))
        self.pending = [
            e
            for e in self.pending
            if e.event_id not in result.sent and e.event_id not in result.failed
        ]
        self.failed.update(result.failed)
        return len(result.sent)

    def counts(self):
        return len(self.pending), len(self.failed)


class FakeSender:
    """Stores what it is sent. `script` holds the outcomes of the first calls (None: succeed);
    events whose action is partner.bad are refused as invalid."""

    def __init__(self, script=()):
        self.script = list(script)
        self.batches: list[list[Event]] = []

    def send(self, events):
        if self.script:
            error = self.script.pop(0)
            if error is not None:
                raise error
        if any(e.action == "partner.bad" for e in events):
            raise Rejected("action: not allowed")
        self.batches.append(events)


class StopAfter:
    """A stop signal that records each pause and ends the relay after `pauses` of them."""

    def __init__(self, pauses: int):
        self.pauses = pauses
        self.waits: list[float] = []

    def is_set(self):
        return False

    def wait(self, timeout):
        self.waits.append(timeout)
        return len(self.waits) >= self.pauses


def relay(outbox, sender, meter=None, **kwargs) -> Relay:
    r = Relay(outbox, sender, meter=meter, **kwargs)
    r._jitter = lambda d: d  # tests read the pauses exactly
    return r


def test_once_sends_batches_of_at_most_batch_size():
    outbox, sender = FakeOutbox(5), FakeSender()
    r = relay(outbox, sender, batch_size=2)
    assert [r.once(), r.once(), r.once(), r.once()] == [2, 2, 1, 0]
    assert [len(b) for b in sender.batches] == [2, 2, 1]
    assert outbox.counts() == (0, 0)


def test_once_keeps_the_batch_when_compliance_is_down():
    outbox, sender = FakeOutbox(3), FakeSender([DOWN])
    r = relay(outbox, sender)
    with pytest.raises(ConnectionError):
        r.once()
    assert outbox.counts() == (3, 0)
    assert r.once() == 3


def test_a_rejected_batch_is_sent_one_by_one_and_only_the_bad_event_fails(caplog):
    outbox, sender = FakeOutbox(4, bad={2}), FakeSender()
    with caplog.at_level(logging.ERROR, logger="brokerflow.audit"):
        assert relay(outbox, sender).once() == 3
    assert outbox.failed == {sample(2).event_id: "action: not allowed"}
    assert outbox.counts() == (0, 1)
    assert [len(b) for b in sender.batches] == [1, 1, 1]
    assert sample(2).event_id in caplog.text


def test_a_transport_error_while_isolating_keeps_the_whole_batch():
    # The batch is refused, the first single is sent, the second finds compliance-node gone.
    outbox, sender = FakeOutbox(3, bad={1}), FakeSender([None, None, DOWN])
    r = relay(outbox, sender)
    with pytest.raises(ConnectionError):
        r.once()
    assert outbox.counts() == (3, 0)


def test_run_backs_off_one_second_doubling_to_thirty_and_counts_errors():
    reader = InMemoryMetricReader()
    meter = MeterProvider(metric_readers=[reader]).get_meter("test")
    outbox, sender = FakeOutbox(1), FakeSender([DOWN] * 7)
    stop = StopAfter(7)
    relay(outbox, sender, meter).run(stop)
    assert stop.waits == [1, 2, 4, 8, 16, 30, 30]
    assert metric(reader, "audit_relay_errors") == 7


def test_run_pauses_for_the_interval_after_a_partial_batch_and_drains_full_ones_at_once():
    outbox, sender = FakeOutbox(5), FakeSender()
    stop = StopAfter(1)
    relay(outbox, sender, batch_size=2, interval=0.5).run(stop)
    assert [len(b) for b in sender.batches] == [2, 2, 1]
    assert stop.waits == [0.5]


def test_run_survives_an_unexpected_error_and_logs_it(caplog):
    outbox = FakeOutbox(1)
    outbox.claim_errors = [ValueError("unexpected")]
    stop = StopAfter(2)
    with caplog.at_level(logging.WARNING, logger="brokerflow.audit"):
        relay(outbox, FakeSender()).run(stop)
    assert outbox.counts() == (0, 0)
    assert "unexpected" in caplog.text


def test_the_pause_after_thousands_of_failures_is_still_the_maximum():
    r = relay(FakeOutbox(0), FakeSender())
    assert [r._backoff(n) for n in (6, 7, 1025, 1026, 100_000)] == [30, 30, 30, 30, 30]


def test_run_keeps_going_past_a_thousand_failures_in_a_row(caplog):
    caplog.set_level(logging.CRITICAL, logger="brokerflow.audit")  # 1,100 tracebacks are slow
    outbox, sender = FakeOutbox(1), FakeSender([DOWN] * 1100)
    stop = StopAfter(1100)
    relay(outbox, sender).run(stop)
    assert len(stop.waits) == 1100
    assert stop.waits[-1] == 30


@pytest.mark.parametrize(
    ("bad", "field"),
    [
        (sample(1, details={"n": 31337}), "details"),
        (sample(1, details={"note": None}), "details"),
        (sample(1, details={7: "x"}), "details"),
        (sample(1, outcome="zzz-unknown"), "outcome"),
    ],
)
def test_a_malformed_event_fails_alone_and_does_not_block_the_rest(compliance, bad, field):
    handler, url = compliance
    outbox = FakeOutbox(0)
    good = sample(2)
    outbox.pending = [bad, good]
    assert Relay(outbox, ThriftSender(url, "partner-python"), meter=None).once() == 1
    assert [e.eventId for _, events in handler.calls for e in events] == [good.event_id]
    assert list(outbox.failed) == [bad.event_id]
    reason = outbox.failed[bad.event_id]
    assert field in reason
    assert "31337" not in reason and "zzz-unknown" not in reason


def test_jitter_stays_between_half_and_all():
    for _ in range(200):
        assert 5 <= audit._equal_jitter(10) <= 10


def test_start_runs_in_a_named_daemon_thread_and_stop_ends_it_promptly():
    relay_ = Relay(FakeOutbox(0), FakeSender(), interval=60.0)
    stop = relay_.start()
    thread = next(t for t in threading.enumerate() if t.name == "audit-relay")
    assert thread.daemon
    stop.set()
    thread.join(timeout=2)
    assert not thread.is_alive()


def test_gauges_report_pending_and_failed():
    reader = InMemoryMetricReader()
    meter = MeterProvider(metric_readers=[reader]).get_meter("test")
    outbox = FakeOutbox(3, bad={0})
    r = relay(outbox, FakeSender(), meter, batch_size=3)
    assert (metric(reader, "audit_outbox_pending"), metric(reader, "audit_outbox_failed")) == (3, 0)
    r.once()
    assert (metric(reader, "audit_outbox_pending"), metric(reader, "audit_outbox_failed")) == (0, 1)


def metric(reader, name):
    data = reader.get_metrics_data()
    for resource in data.resource_metrics if data else []:
        for scope in resource.scope_metrics:
            for m in scope.metrics:
                if m.name == name:
                    return sum(p.value for p in m.data.data_points)
    return 0


# --- the sender, against a real HTTP server running the generated processor --------------------


class Compliance:
    def __init__(self):
        self.calls: list[tuple[RequestContext, list]] = []
        self.refuse = False

    def recordAuditEvents(self, rc, events):
        if self.refuse:
            raise ValidationError(
                message="invalid events", fields=[FieldError(field="action", message="bad")]
            )
        self.calls.append((rc, events))


@pytest.fixture
def compliance():
    handler = Compliance()
    processor = ComplianceService.Processor(handler)

    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            out = TTransport.TMemoryBuffer()
            processor.process(
                TBinaryProtocol.TBinaryProtocol(TTransport.TMemoryBuffer(body)),
                TBinaryProtocol.TBinaryProtocol(out),
            )
            self.send_response(200)
            self.send_header("Content-Length", str(len(out.getvalue())))
            self.end_headers()
            self.wfile.write(out.getvalue())

        def log_message(self, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield handler, f"http://127.0.0.1:{httpd.server_port}/thrift"
    httpd.shutdown()
    httpd.server_close()
    thread.join()


def test_the_sender_sends_as_the_service(compliance):
    handler, url = compliance
    ThriftSender(url, "partner-python").send([sample(1), sample(2, role="", resource_id="")])
    rc, events = handler.calls[0]
    assert (rc.userId, rc.role) == ("partner-python", "service")
    assert rc.requestId
    first, second = events
    assert first.eventId == sample(1).event_id
    assert first.occurredAt == "2027-01-05T10:00:01.123456Z"
    assert first.outcome == AuditOutcome.SUCCESS
    assert first.details == {"task": "Appraisal"}
    assert (first.role, first.resourceId, first.traceId) == (
        "coordinator",
        "t-1",
        sample(1).trace_id,
    )
    assert (second.role, second.resourceId) == (None, None)


def test_the_sender_turns_a_validation_error_into_a_rejection(compliance):
    handler, url = compliance
    handler.refuse = True
    with pytest.raises(Rejected) as raised:
        ThriftSender(url, "partner-python").send([sample(1)])
    assert raised.value.reason == "invalid events; action: bad"


def test_the_sender_reports_an_unreachable_service():
    with pytest.raises(OSError):
        ThriftSender("http://127.0.0.1:1/thrift", "partner-python", 1.0).send([sample(1)])


# --- the outbox, against a real Postgres -------------------------------------------------------


@pytest.fixture(scope="module")
def admin_url():
    with postgres_url() as url:
        yield url


@pytest.fixture
def outbox_url(admin_url):
    """A database role and schema of its own, with the outbox table."""
    url = service_database_url(admin_url, f"audit_{uuid.uuid4().hex[:8]}")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(OUTBOX_SCHEMA)
    return url


def record_all(url, *events):
    with psycopg.connect(url) as conn:
        for e in events:
            record(conn, e)


pytestmark_containers = pytest.mark.skipif(containers_disabled, reason="SKIP_CONTAINER_TESTS=true")


@pytestmark_containers
def test_record_commits_with_the_callers_transaction(outbox_url):
    record_all(outbox_url, sample(1))
    assert PostgresOutbox(outbox_url).counts() == (1, 0)


@pytestmark_containers
def test_record_rolls_back_with_the_callers_transaction(outbox_url):
    with pytest.raises(RuntimeError), psycopg.connect(outbox_url) as conn:
        record(conn, sample(1))
        raise RuntimeError("the change failed")
    assert PostgresOutbox(outbox_url).counts() == (0, 0)


@pytestmark_containers
def test_a_claimed_event_equals_the_recorded_one(outbox_url):
    events = [
        sample(1),
        sample(
            2, role="", resource_id="", request_id="", correlation_id="", trace_id="", details={}
        ),
    ]
    record_all(outbox_url, *events)
    claimed: list[Event] = []
    PostgresOutbox(outbox_url).claim(10, lambda batch: claimed.extend(batch) or Result())
    assert claimed == events


@pytestmark_containers
def test_empty_optional_fields_are_stored_as_null(outbox_url):
    record_all(outbox_url, sample(1, role="", resource_id="", trace_id=""))
    with psycopg.connect(outbox_url) as conn:
        row = conn.execute(
            "SELECT role, resource_id, trace_id, details FROM audit_outbox"
        ).fetchone()
    assert row == (None, None, None, {"task": "Appraisal"})


@pytestmark_containers
def test_claim_sends_oldest_first_and_deletes_what_was_sent(outbox_url):
    record_all(outbox_url, sample(3), sample(1), sample(2))
    outbox, seen = PostgresOutbox(outbox_url), []

    def send(batch):
        seen.extend(e.event_id for e in batch)
        return Result(sent=[e.event_id for e in batch])

    assert outbox.claim(2, send) == 2
    assert seen == [sample(1).event_id, sample(2).event_id]
    assert outbox.counts() == (1, 0)
    assert outbox.claim(2, send) == 1
    assert outbox.claim(2, send) == 0


@pytestmark_containers
def test_an_error_from_the_callback_changes_nothing(outbox_url):
    record_all(outbox_url, sample(1))
    outbox = PostgresOutbox(outbox_url)

    def fail(batch):
        raise ConnectionError("down")

    with pytest.raises(ConnectionError):
        outbox.claim(10, fail)
    assert outbox.counts() == (1, 0)


@pytestmark_containers
def test_two_claims_at_once_never_share_a_row(outbox_url):
    record_all(outbox_url, *[sample(i) for i in range(4)])
    outbox = PostgresOutbox(outbox_url)
    holding, release = threading.Event(), threading.Event()
    first: list[str] = []

    def hold(batch):
        first.extend(e.event_id for e in batch)
        holding.set()
        assert release.wait(10)
        return Result(sent=first)

    worker = threading.Thread(target=outbox.claim, args=(2, hold))
    worker.start()
    assert holding.wait(10)
    second: list[str] = []
    outbox.claim(2, lambda batch: second.extend(e.event_id for e in batch) or Result(sent=second))
    release.set()
    worker.join(10)
    assert len(first) == len(second) == 2
    assert not set(first) & set(second)
    assert outbox.counts() == (0, 0)


@pytestmark_containers
def test_failed_rows_stay_with_their_reason_and_are_not_claimed_again(outbox_url):
    record_all(outbox_url, sample(1), sample(2))
    outbox = PostgresOutbox(outbox_url)
    outbox.claim(
        10, lambda batch: Result(sent=[batch[0].event_id], failed={batch[1].event_id: "bad action"})
    )
    assert outbox.counts() == (0, 1)
    assert outbox.claim(10, lambda batch: Result()) == 0
    with psycopg.connect(outbox_url) as conn:
        row = conn.execute(
            "SELECT event_id::text, error, failed_at IS NOT NULL FROM audit_outbox"
        ).fetchone()
    assert row == (sample(2).event_id, "bad action", True)


def test_claim_and_counts_give_up_connecting_after_two_seconds(monkeypatch):
    timeouts = []

    def connect(url, **options):
        timeouts.append(options.get("connect_timeout"))
        raise psycopg.OperationalError("no database")

    monkeypatch.setattr(audit.psycopg, "connect", connect)
    outbox = PostgresOutbox("postgresql://nowhere/brokerflow")
    for call in (lambda: outbox.claim(10, lambda batch: Result()), outbox.counts):
        with pytest.raises(psycopg.OperationalError):
            call()
    assert timeouts == [2, 2]
