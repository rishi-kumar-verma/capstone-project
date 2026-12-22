"""The rules of partner tasks: what a valid task is, how its status may change and how urgent it is.

No I/O here. The rules raise plain exceptions of their own; the handler turns them into the Thrift
ones, which cannot pass through a context manager.
"""

import re
import uuid
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from enum import StrEnum

MAX_TITLE = 120
MAX_COMPANY = 100
MAX_NOTE = 500
MAX_SLA_HOURS = 2160  # 90 days
DUE_SOON_WINDOW = timedelta(hours=24)

_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")  # Unicode's Cc characters
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)


class PartnerType(StrEnum):
    ESCROW = "escrow"
    TITLE = "title"
    MORTGAGE = "mortgage"
    INSPECTION = "inspection"
    APPRAISAL = "appraisal"


class TaskStatus(StrEnum):
    ASSIGNED = "assigned"
    IN_PROGRESS = "in_progress"
    BLOCKED = "blocked"
    ESCALATED = "escalated"
    DONE = "done"


class TaskHealth(StrEnum):
    ON_TRACK = "on_track"
    DUE_SOON = "due_soon"
    OVERDUE = "overdue"
    COMPLETE = "complete"


def label(value: PartnerType | TaskStatus) -> str:
    """The value as people read it: "In progress"."""
    return value.replace("_", " ").capitalize()


def transaction_key(transaction_id: str | None) -> str | None:
    """The id as transaction-go spells it, which is how tasks keep it: a UUID in lowercase. It
    accepts other spellings, such as capitals. An id that is not a UUID stays as it is."""
    if transaction_id and _UUID.fullmatch(transaction_id):
        return transaction_id.lower()
    return transaction_id


def _clean(text: str | None) -> str:
    """The text without control characters and outer spaces. Postgres refuses NUL."""
    return _CONTROL.sub("", text or "").strip()


class Invalid(Exception):  # noqa: N818 - reads as the answer it becomes
    """The request breaks a rule. errors holds a (field, message) pair for each wrong field."""

    def __init__(self, errors: list[tuple[str, str]]) -> None:
        super().__init__("; ".join(f"{field}: {message}" for field, message in errors))
        self.errors = errors


class Refused(Exception):  # noqa: N818 - reads as the answer it becomes
    """The request is valid, but the task's state does not allow it. The text says why."""


@dataclass(frozen=True)
class StatusChange:
    status: TaskStatus
    note: str | None
    recorded_by: str
    recorded_at: datetime


@dataclass(frozen=True)
class NewTask:
    """A validated request for a task."""

    partner_type: PartnerType
    title: str
    company: str
    sla_hours: int


@dataclass(frozen=True)
class Task:
    id: str
    transaction_id: str
    address: str
    partner_type: PartnerType
    title: str
    company: str
    sla_hours: int
    due_at: datetime
    created_at: datetime
    history: tuple[StatusChange, ...]  # newest first, never empty

    @property
    def status(self) -> TaskStatus:
        return self.history[0].status

    def health(self, now: datetime) -> TaskHealth:
        if self.status is TaskStatus.DONE:
            return TaskHealth.COMPLETE
        if now > self.due_at:
            return TaskHealth.OVERDUE
        if self.due_at - now <= DUE_SOON_WINDOW:
            return TaskHealth.DUE_SOON
        return TaskHealth.ON_TRACK


def validate_new_task(
    partner_type: PartnerType | None, title: str | None, company: str | None, sla_hours: int | None
) -> NewTask:
    """Returns the request with its text cleaned, or raises Invalid naming every wrong field."""
    title, company = _clean(title), _clean(company)
    errors = []
    if partner_type is None:
        errors.append(("partnerType", "Choose a partner type."))
    if not title:
        errors.append(("title", "Enter what the partner should do."))
    elif len(title) > MAX_TITLE:
        errors.append(("title", f"Use at most {MAX_TITLE} characters."))
    if not company:
        errors.append(("company", "Enter the partner's company."))
    elif len(company) > MAX_COMPANY:
        errors.append(("company", f"Use at most {MAX_COMPANY} characters."))
    if sla_hours is None or not 1 <= sla_hours <= MAX_SLA_HOURS:
        errors.append(("slaHours", f"Use a whole number of hours from 1 to {MAX_SLA_HOURS:,}."))
    if errors:
        raise Invalid(errors)
    return NewTask(partner_type, title, company, sla_hours)


def validate_update(status: TaskStatus | None, note: str | None) -> str | None:
    """Returns the note cleaned (a blank one is None), or raises Invalid naming every wrong
    field."""
    note = _clean(note) or None
    errors = []
    if status is None or status is TaskStatus.ASSIGNED:
        errors.append(("status", "Choose In progress, Blocked, Escalated or Done."))
    if note is None and status in (TaskStatus.BLOCKED, TaskStatus.ESCALATED):
        errors.append(("note", "Say why in a note."))
    elif note is not None and len(note) > MAX_NOTE:
        errors.append(("note", f"Use at most {MAX_NOTE} characters."))
    if errors:
        raise Invalid(errors)
    return note


def assign(new: NewTask, *, transaction_id: str, address: str, by: str, now: datetime) -> Task:
    """A new task for a transaction. Its allowed time starts now."""
    return Task(
        id=str(uuid.uuid4()),
        transaction_id=transaction_id,
        address=address,
        partner_type=new.partner_type,
        title=new.title,
        company=new.company,
        sla_hours=new.sla_hours,
        due_at=now + timedelta(hours=new.sla_hours),
        created_at=now,
        history=(StatusChange(TaskStatus.ASSIGNED, None, by, now),),
    )


def change_status(
    task: Task, status: TaskStatus, note: str | None, *, by: str, now: datetime
) -> Task:
    """The task with a validated update added to its history. Done is final, and repeating the
    current status needs a note: without one there is nothing to record."""
    if task.status is TaskStatus.DONE:
        raise Refused("This task is already done.")
    if task.status is status and note is None:
        raise Refused("The task already has this status.")
    return replace(task, history=(StatusChange(status, note, by, now), *task.history))
