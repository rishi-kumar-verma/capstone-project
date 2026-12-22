"""Answers PartnerService's Thrift calls: checks the caller's scope, applies the rules in domain.py
and saves through store.py.

Those two raise plain exceptions, which become the Thrift ones here, outside every "with" block:
the generated exceptions are immutable, and a context manager they pass through breaks on them.
"""

import logging
import os
from collections.abc import Callable
from datetime import UTC, datetime
from enum import Enum

from brokerflow_contracts.common.ttypes import (
    Conflict,
    FieldError,
    NotFound,
    PageInfo,
    PageRequest,
    RequestContext,
    ValidationError,
)
from brokerflow_contracts.partner import ttypes
from brokerflow_contracts.transaction.ttypes import TransactionStatus
from brokerflow_observability import health_status
from brokerflow_observability.audit import Event, new_event
from partner_service import SERVICE_NAME
from partner_service.domain import (
    Invalid,
    PartnerType,
    Refused,
    Task,
    TaskHealth,
    TaskStatus,
    assign,
    change_status,
    label,
    transaction_key,
    validate_new_task,
    validate_update,
)
from partner_service.store import Store, TaskNotFound
from partner_service.transactions import ReadTransaction

MAX_PAGE_SIZE = 100

log = logging.getLogger("brokerflow.partner")


class Handler:
    def __init__(
        self,
        store: Store,
        read_transaction: ReadTransaction,
        now: Callable[[], datetime],
        ready=None,
    ) -> None:
        self._store = store
        self._read_transaction = read_transaction
        self._now = now
        self._ready = ready
        self._version = os.environ.get("SERVICE_VERSION", "dev")

    def health(self):
        return health_status(SERVICE_NAME, self._version, self._ready)

    def listTasks(self, rc, transaction_id):
        now = self._now()
        return [_to_thrift(task, now) for task in self._store.for_transaction(transaction_id)]

    def assignTask(self, rc, req):
        if _own_scope(rc):
            # Assigning needs partner:manage, which no role holds at "own" scope.
            raise NotFound(message="transaction not found")
        req = req or ttypes.AssignTaskRequest()
        try:
            new = validate_new_task(
                _from_thrift(PartnerType, req.partnerType), req.title, req.company, req.slaHours
            )
        except Invalid as invalid:
            raise _validation_error(invalid) from None
        request_id = (rc and rc.requestId) or ""
        # A repeat gets the first answer (ADR-005), even if the sale has closed since or
        # transaction-go is down.
        earlier = self._store.for_request(request_id)
        if earlier:
            if earlier.transaction_id != transaction_key(req.transactionId):
                raise Conflict(message="request id already used")
            return _to_thrift(earlier, self._now())
        try:
            transaction = self._read_transaction(rc, req.transactionId)
        except NotFound:
            raise NotFound(message="transaction not found") from None
        if transaction.status != TransactionStatus.ACTIVE:
            raise Conflict(message="Tasks can be assigned only while the transaction is active.")

        now = self._now()
        task = assign(
            new,
            # transaction-go's own spelling of the id: it also accepts others, such as capitals.
            transaction_id=transaction.id,
            address=transaction.propertyAddress,
            by=_user(rc),
            now=now,
        )
        details = {"company": task.company, "due": _rfc3339(task.due_at)}
        event = _event(rc, now, "partner.assign", task, details)
        # Two copies that arrive at once both get here; the store saves one of them.
        saved, created = self._store.create(task, request_id, event)
        if saved.transaction_id != task.transaction_id:
            raise Conflict(message="request id already used")
        if created:
            log.info("task %s assigned on transaction %s", saved.id, saved.transaction_id)
        return _to_thrift(saved, now)

    def updateTask(self, rc, req):
        if _own_scope(rc):
            raise NotFound(message="task not found")
        req = req or ttypes.UpdateTaskRequest()
        status = _from_thrift(TaskStatus, req.status)
        try:
            note = validate_update(status, req.note)
        except Invalid as invalid:
            raise _validation_error(invalid) from None
        now = self._now()

        def change(task: Task) -> tuple[Task, Event]:
            changed = change_status(task, status, note, by=_user(rc), now=now)
            details = {"status": label(status)}
            if note:
                details["note"] = note
            return changed, _event(rc, now, "partner.update", task, details)

        try:
            task = self._store.update(req.transactionId, req.taskId, change)
        except TaskNotFound:
            raise NotFound(message="task not found") from None
        except Refused as refused:
            raise Conflict(message=str(refused)) from None
        return _to_thrift(task, now)

    def listOpenTasks(self, rc, task_filter, page):
        now = self._now()
        task_filter = task_filter or ttypes.TaskFilter()
        page = page or PageRequest()
        number, size = max(page.page, 1), min(max(page.pageSize, 1), MAX_PAGE_SIZE)
        partner_type = _from_thrift(PartnerType, task_filter.partnerType)
        health = _from_thrift(TaskHealth, task_filter.health)
        # No task has a type or a health this service does not know.
        unknown = (partner_type is None and task_filter.partnerType is not None) or (
            health is None and task_filter.health is not None
        )
        tasks, total = [], 0
        if not unknown and not _own_scope(rc):
            tasks, total = self._store.open_tasks(
                now, partner_type=partner_type, health=health, page=number, size=size
            )
        return ttypes.TaskPage(
            items=[_to_thrift(task, now) for task in tasks],
            page=PageInfo(page=number, pageSize=size, total=total),
        )


def _own_scope(rc: RequestContext | None) -> bool:
    """Whether the caller is limited to their own records. Absent or "all" is unrestricted; any
    other value counts as "own"."""
    return ((rc and rc.scope) or "all") != "all"


def _user(rc: RequestContext | None) -> str:
    return (rc and rc.userId) or "unknown"


def _event(
    rc: RequestContext | None, now: datetime, action: str, task: Task, details: dict[str, str]
) -> Event:
    """An audit event about a task, kept with its transaction so that its Activity shows it."""
    return new_event(
        rc,
        now,
        source=SERVICE_NAME,
        action=action,
        resource_type="transaction",
        resource_id=task.transaction_id,
        details={"partner": label(task.partner_type), "task": task.title, **details},
    )


def _from_thrift[E: Enum](enum: type[E], code: int | None) -> E | None:
    """The domain's value for a Thrift enum code, or None for an absent or unknown one. Both sides
    use the same names."""
    codes = getattr(ttypes, enum.__name__)
    return next((value for value in enum if getattr(codes, value.name) == code), None)


def _to_code(value: Enum) -> int:
    return getattr(getattr(ttypes, type(value).__name__), value.name)


def _to_thrift(task: Task, now: datetime) -> ttypes.PartnerTask:
    return ttypes.PartnerTask(
        id=task.id,
        transactionId=task.transaction_id,
        address=task.address,
        partnerType=_to_code(task.partner_type),
        title=task.title,
        company=task.company,
        slaHours=task.sla_hours,
        dueAt=_rfc3339(task.due_at),
        status=_to_code(task.status),
        health=_to_code(task.health(now)),
        createdAt=_rfc3339(task.created_at),
        history=[
            ttypes.StatusChange(
                status=_to_code(change.status),
                note=change.note,
                recordedBy=change.recorded_by,
                recordedAt=_rfc3339(change.recorded_at),
            )
            for change in task.history
        ],
    )


def _validation_error(invalid: Invalid) -> ValidationError:
    return ValidationError(
        message="partner task is invalid",
        fields=[FieldError(field=field, message=message) for field, message in invalid.errors],
    )


def _rfc3339(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
