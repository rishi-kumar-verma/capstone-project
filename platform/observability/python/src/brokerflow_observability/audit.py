"""Records what users and services do (ADR-009). A service writes each event to its own audit_outbox
table in the same database transaction as the change it describes (record); a Relay hands the events
to compliance-node, which keeps the append-only trail. Same behaviour as the Go kit's audit package.
"""

import logging
import random
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime

import psycopg
from opentelemetry import metrics, trace
from opentelemetry.metrics import Meter, Observation
from psycopg.types.json import Jsonb

from brokerflow_contracts.common.ttypes import RequestContext, ValidationError
from brokerflow_contracts.compliance import ComplianceService
from brokerflow_contracts.compliance.ttypes import AuditEvent, AuditOutcome
from brokerflow_observability.thrift_client import ThriftCaller

log = logging.getLogger("brokerflow.audit")

# Creates the outbox. Each service puts the same statements in its own migrations; the kit's tests
# create the table from here. Statement for statement the Go kit's audit.OutboxSchema.
OUTBOX_SCHEMA = """CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;"""

_OUTCOMES = {
    "success": AuditOutcome.SUCCESS,
    "denied": AuditOutcome.DENIED,
    "failure": AuditOutcome.FAILURE,
}


@dataclass(frozen=True)
class Event:
    """One audit event. action is "<resource>.<verb>", e.g. "partner.assign". Events about a
    transaction use resource_type "transaction" and the transaction's id, so its Activity lists
    them all. Empty strings stand for "not set"."""

    event_id: str
    occurred_at: datetime
    source: str
    actor_id: str
    action: str
    resource_type: str
    resource_id: str = ""
    role: str = ""
    outcome: str = "success"
    details: dict[str, str] = field(default_factory=dict)
    request_id: str = ""
    correlation_id: str = ""
    trace_id: str = ""


def new_event(
    rc: RequestContext | None,
    now: datetime,
    *,
    source: str,
    action: str,
    resource_type: str,
    resource_id: str,
    details: dict[str, str],
) -> Event:
    """Completes an event for a change made at now on behalf of the caller in rc: a fresh id, the
    actor and role, the request and correlation ids, and the trace id of the current span."""
    span_context = trace.get_current_span().get_span_context()
    return Event(
        event_id=str(uuid.uuid4()),
        occurred_at=now.astimezone(UTC),
        source=source,
        actor_id=(rc and rc.userId) or "unknown",
        role=(rc and rc.role) or "",
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details,
        request_id=(rc and rc.requestId) or "",
        correlation_id=(rc and rc.correlationId) or "",
        trace_id=format(span_context.trace_id, "032x") if span_context.is_valid else "",
    )


def record(conn: psycopg.Connection, event: Event) -> None:
    """Adds event to the outbox through conn's transaction, so it commits or rolls back with the
    change it describes."""
    conn.execute(
        """INSERT INTO audit_outbox
        (event_id, occurred_at, source, actor_id, role, action, resource_type, resource_id, outcome,
         details, request_id, correlation_id, trace_id)
        VALUES (%s, %s, %s, %s, NULLIF(%s, ''), %s, %s, NULLIF(%s, ''), %s, %s, NULLIF(%s, ''),
                NULLIF(%s, ''), NULLIF(%s, ''))""",
        (
            event.event_id,
            event.occurred_at,
            event.source,
            event.actor_id,
            event.role,
            event.action,
            event.resource_type,
            event.resource_id,
            event.outcome,
            Jsonb(event.details),
            event.request_id,
            event.correlation_id,
            event.trace_id,
        ),
    )


class Rejected(Exception):  # noqa: N818 - the Go kit's RejectedError
    """compliance-node refused the events as invalid: sending them again cannot succeed."""

    def __init__(self, reason: str) -> None:
        super().__init__(f"audit events rejected: {reason}")
        self.reason = reason


@dataclass
class Result:
    """What became of a claimed batch: sent events leave the outbox; failed events (event id to
    reason) stay, marked failed, and are never sent again."""

    sent: list[str] = field(default_factory=list)
    failed: dict[str, str] = field(default_factory=dict)


class PostgresOutbox:
    """The audit_outbox table in the service's own database. Each claim and count uses a fresh
    connection."""

    def __init__(self, database_url: str) -> None:
        self._url = database_url

    def claim(self, limit: int, fn: Callable[[list[Event]], Result]) -> int:
        """Locks up to limit unsent events, oldest first, hands them to fn and applies its Result,
        all in one transaction. The rows stay locked while fn runs and other relays skip them
        (SKIP LOCKED), so no two relays send the same event. An error from fn rolls everything
        back. Returns how many events were sent."""
        with psycopg.connect(self._url, connect_timeout=2) as conn:
            rows = conn.execute(
                """SELECT event_id::text, occurred_at, source, actor_id, coalesce(role, ''), action,
                    resource_type, coalesce(resource_id, ''), outcome, details,
                    coalesce(request_id, ''), coalesce(correlation_id, ''), coalesce(trace_id, '')
                FROM audit_outbox WHERE failed_at IS NULL
                ORDER BY occurred_at, event_id LIMIT %s FOR UPDATE SKIP LOCKED""",
                (limit,),
            ).fetchall()
            if not rows:
                return 0
            events = [
                Event(
                    event_id=r[0],
                    occurred_at=r[1].astimezone(UTC),
                    source=r[2],
                    actor_id=r[3],
                    role=r[4],
                    action=r[5],
                    resource_type=r[6],
                    resource_id=r[7],
                    outcome=r[8],
                    details=r[9],
                    request_id=r[10],
                    correlation_id=r[11],
                    trace_id=r[12],
                )
                for r in rows
            ]
            result = fn(events)
            if result.sent:
                conn.execute(
                    "DELETE FROM audit_outbox WHERE event_id = ANY(%s::uuid[])", (result.sent,)
                )
            for event_id, reason in result.failed.items():
                conn.execute(
                    "UPDATE audit_outbox SET failed_at = now(), error = %s WHERE event_id = %s",
                    (reason, event_id),
                )
            return len(result.sent)

    def counts(self) -> tuple[int, int]:
        """The events waiting to be sent and those compliance-node rejected."""
        with psycopg.connect(self._url, connect_timeout=2) as conn:
            row = conn.execute(
                """SELECT count(*) FILTER (WHERE failed_at IS NULL),
                          count(*) FILTER (WHERE failed_at IS NOT NULL)
                FROM audit_outbox"""
            ).fetchone()
        return row[0], row[1]


class ThriftSender:
    """Sends events to compliance-node's recordAuditEvents."""

    def __init__(self, url: str, source: str, timeout_seconds: float = 5.0) -> None:
        self._caller = ThriftCaller(url, ComplianceService.Client, timeout_seconds)
        self._source = source  # the calling service, sent as the RequestContext user

    def send(self, events: list[Event]) -> None:
        rc = RequestContext(requestId=str(uuid.uuid4()), userId=self._source, role="service")
        try:
            self._caller.call("recordAuditEvents", rc, [_to_thrift(e) for e in events])
        except ValidationError as invalid:
            parts = [invalid.message, *(f"{f.field}: {f.message}" for f in invalid.fields or [])]
            raise Rejected("; ".join(parts)) from None


def _to_thrift(event: Event) -> AuditEvent:
    # Refused here as compliance-node would refuse it, so the relay fails this event alone. The
    # reasons name the field, never the value: audit details may hold anything.
    if event.outcome not in _OUTCOMES:
        raise Rejected("outcome: not one of success, denied, failure")
    if not all(isinstance(k, str) and isinstance(v, str) for k, v in event.details.items()):
        raise Rejected("details: every key and value must be a string")
    # RFC 3339 in UTC with the shortest fraction, as the Go kit sends it.
    occurred_at = event.occurred_at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S")
    if event.occurred_at.microsecond:
        occurred_at += f".{event.occurred_at.microsecond:06d}".rstrip("0")
    return AuditEvent(
        eventId=event.event_id,
        occurredAt=occurred_at + "Z",
        source=event.source,
        actorId=event.actor_id,
        role=event.role or None,
        action=event.action,
        resourceType=event.resource_type,
        resourceId=event.resource_id or None,
        outcome=_OUTCOMES[event.outcome],
        details=event.details,
        requestId=event.request_id or None,
        correlationId=event.correlation_id or None,
        traceId=event.trace_id or None,
    )


def _equal_jitter(d: float) -> float:
    """Spreads the retries of several replicas: a random pause between d/2 and d."""
    return random.uniform(d / 2, d)  # noqa: S311 - retry jitter, not a secret


class Relay:
    """Moves events from the outbox to compliance-node (ADR-009). Delivery is at least once;
    compliance-node stores each event id once.

    interval is the pause after a partial batch and the first pause after a failure; max_backoff
    the longest pause after failures in a row.
    """

    def __init__(
        self,
        outbox,
        sender,
        *,
        interval: float = 1.0,
        max_backoff: float = 30.0,
        batch_size: int = 100,
        meter: Meter | None = None,
    ) -> None:
        self._outbox = outbox
        self._sender = sender
        self._interval = interval
        self._max_backoff = max_backoff
        self._batch_size = batch_size
        self._jitter = _equal_jitter
        meter = meter or metrics.get_meter("brokerflow.audit")
        self._errors = meter.create_counter(
            "audit_relay_errors",
            description="Failed attempts to hand audit events to compliance-node.",
        )
        meter.create_observable_gauge(
            "audit_outbox_pending",
            callbacks=[lambda _: [Observation(outbox.counts()[0])]],
            description="Audit events waiting in the outbox.",
        )
        meter.create_observable_gauge(
            "audit_outbox_failed",
            callbacks=[lambda _: [Observation(outbox.counts()[1])]],
            description="Audit events compliance-node rejected; see the outbox's error column.",
        )

    def run(self, stop: threading.Event) -> None:
        """Relays until stop is set. A full batch is followed at once by the next one. An error in
        one round is logged and counted, never ends the loop."""
        failures = 0
        while not stop.is_set():
            wait = self._interval
            try:
                sent = self.once()
            except Exception as exc:  # noqa: BLE001 - the relay must outlive any one round
                failures += 1
                self._errors.add(1)
                wait = self._backoff(failures)
                log.warning("audit relay failed: %s, retry in %.1fs", exc, wait, exc_info=exc)
            else:
                failures = 0
                if sent == self._batch_size:
                    continue
            if stop.wait(wait):
                return

    def start(self) -> threading.Event:
        """Runs the relay in a daemon thread named "audit-relay"; set the event to stop it."""
        stop = threading.Event()
        threading.Thread(target=self.run, args=(stop,), name="audit-relay", daemon=True).start()
        return stop

    def once(self) -> int:
        """Relays one batch. If compliance-node rejects it, the events are sent one by one:
        rejected ones are marked failed and logged, the rest are stored. Any other error leaves
        the batch as it was."""
        return self._outbox.claim(self._batch_size, self._relay)

    def _relay(self, events: list[Event]) -> Result:
        tracer = trace.get_tracer("brokerflow.audit")
        with tracer.start_as_current_span("audit relay", attributes={"audit.events": len(events)}):
            try:
                self._sender.send(events)
                return Result(sent=[e.event_id for e in events])
            except Rejected:
                pass
            result = Result()
            for event in events:
                try:
                    self._sender.send([event])
                    result.sent.append(event.event_id)
                except Rejected as rejected:
                    result.failed[event.event_id] = rejected.reason
                    log.error(
                        "audit event rejected: event_id=%s action=%s source=%s reason=%s",
                        event.event_id,
                        event.action,
                        event.source,
                        rejected.reason,
                    )
                # Any other error means compliance-node went away: it propagates and the whole
                # batch stays for later.
            return result

    def _backoff(self, failures: int) -> float:
        """The pause after failures in a row: interval, doubling each time, up to max_backoff,
        with jitter."""
        # Stops doubling at the maximum: 2 ** failures overflows a float after about 1,000 failures.
        pause = self._interval
        for _ in range(1, failures):
            if pause >= self._max_backoff:
                break
            pause *= 2
        return self._jitter(min(pause, self._max_backoff))
