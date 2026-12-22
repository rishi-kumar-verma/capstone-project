from datetime import UTC, datetime, timedelta
from itertools import product

import pytest

from partner_service.domain import (
    Invalid,
    NewTask,
    PartnerType,
    Refused,
    StatusChange,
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

NOW = datetime(2027, 1, 5, 10, 0, tzinfo=UTC)
MICROSECOND = timedelta(microseconds=1)
DAY = timedelta(hours=24)
OPEN = [s for s in TaskStatus if s is not TaskStatus.DONE]


def task_with(status: TaskStatus, due_at: datetime = NOW) -> Task:
    return Task(
        id="0b0e8c52-0000-4000-8000-000000000001",
        transaction_id="t-1",
        address="12 Harbour St, Austin, TX 78701",
        partner_type=PartnerType.TITLE,
        title="Title search",
        company="Lone Star Title",
        sla_hours=240,
        due_at=due_at,
        created_at=NOW,
        history=(StatusChange(status, None, "u-casey", NOW),),
    )


# --- health ------------------------------------------------------------------------------------


@pytest.mark.parametrize("status", OPEN)
@pytest.mark.parametrize(
    ("until_due", "expected"),
    [
        (DAY + MICROSECOND, TaskHealth.ON_TRACK),
        (DAY, TaskHealth.DUE_SOON),
        (DAY - MICROSECOND, TaskHealth.DUE_SOON),
        (MICROSECOND, TaskHealth.DUE_SOON),
        (timedelta(0), TaskHealth.DUE_SOON),
        (-MICROSECOND, TaskHealth.OVERDUE),
    ],
)
def test_an_open_tasks_health_follows_its_due_time(status, until_due, expected):
    assert task_with(status, due_at=NOW + until_due).health(NOW) is expected


@pytest.mark.parametrize("until_due", [DAY * 10, timedelta(0), -DAY])
def test_a_done_task_is_complete_whenever_it_was_due(until_due):
    task = task_with(TaskStatus.DONE, due_at=NOW + until_due)
    assert task.health(NOW) is TaskHealth.COMPLETE


# --- validation --------------------------------------------------------------------------------


def test_a_valid_new_task_is_trimmed():
    new = validate_new_task(PartnerType.TITLE, "  Title search ", "\tLone Star Title\n", 240)
    assert new == NewTask(PartnerType.TITLE, "Title search", "Lone Star Title", 240)


def test_control_characters_are_left_out_before_trimming():
    # Postgres refuses NUL in text.
    new = validate_new_task(PartnerType.TITLE, "\x00 Title\x00 search\x7f ", "Lone\x1b Star\x9f", 1)
    assert (new.title, new.company) == ("Title search", "Lone Star")
    assert validate_update(TaskStatus.BLOCKED, " Waiting\x00 for the lender\x01") == (
        "Waiting for the lender"
    )
    with pytest.raises(Invalid) as refused:
        validate_update(TaskStatus.BLOCKED, "\x00 \x08")
    assert refused.value.errors == [("note", "Say why in a note.")]


@pytest.mark.parametrize(
    ("title", "company", "sla_hours"), [("a", "b", 1), ("a" * 120, "b" * 100, 2160)]
)
def test_the_limits_themselves_are_allowed(title, company, sla_hours):
    new = validate_new_task(PartnerType.ESCROW, title, company, sla_hours)
    assert (new.title, new.company, new.sla_hours) == (title, company, sla_hours)


HOURS = "Use a whole number of hours from 1 to 2,160."


@pytest.mark.parametrize(
    ("change", "field", "message"),
    [
        ({"partner_type": None}, "partnerType", "Choose a partner type."),
        ({"title": None}, "title", "Enter what the partner should do."),
        ({"title": "  "}, "title", "Enter what the partner should do."),
        ({"title": "a" * 121}, "title", "Use at most 120 characters."),
        ({"company": None}, "company", "Enter the partner's company."),
        ({"company": " \t"}, "company", "Enter the partner's company."),
        ({"company": "a" * 101}, "company", "Use at most 100 characters."),
        ({"sla_hours": None}, "slaHours", HOURS),
        ({"sla_hours": 0}, "slaHours", HOURS),
        ({"sla_hours": -1}, "slaHours", HOURS),
        ({"sla_hours": 2161}, "slaHours", HOURS),
    ],
)
def test_an_invalid_new_task_names_the_field(change, field, message):
    valid = {
        "partner_type": PartnerType.TITLE,
        "title": "Title search",
        "company": "Lone Star Title",
        "sla_hours": 240,
    }
    with pytest.raises(Invalid) as refused:
        validate_new_task(**{**valid, **change})
    assert refused.value.errors == [(field, message)]


def test_every_invalid_field_is_named_at_once():
    with pytest.raises(Invalid) as refused:
        validate_new_task(None, "", "", 0)
    assert [field for field, _ in refused.value.errors] == [
        "partnerType",
        "title",
        "company",
        "slaHours",
    ]


@pytest.mark.parametrize(
    ("status", "note", "expected"),
    [
        (TaskStatus.IN_PROGRESS, None, None),
        (TaskStatus.IN_PROGRESS, "  ", None),
        (TaskStatus.DONE, " Report received ", "Report received"),
        (TaskStatus.BLOCKED, "Waiting for the lender", "Waiting for the lender"),
        (TaskStatus.ESCALATED, "x" * 500, "x" * 500),
        (TaskStatus.DONE, f" {'x' * 500} ", "x" * 500),
    ],
)
def test_a_valid_update_is_trimmed_and_a_blank_note_is_none(status, note, expected):
    assert validate_update(status, note) == expected


STATUS = "Choose In progress, Blocked, Escalated or Done."


@pytest.mark.parametrize(
    ("status", "note", "errors"),
    [
        (None, None, [("status", STATUS)]),
        (TaskStatus.ASSIGNED, None, [("status", STATUS)]),
        (TaskStatus.BLOCKED, None, [("note", "Say why in a note.")]),
        (TaskStatus.ESCALATED, "  ", [("note", "Say why in a note.")]),
        (TaskStatus.DONE, "x" * 501, [("note", "Use at most 500 characters.")]),
        (None, "x" * 501, [("status", STATUS), ("note", "Use at most 500 characters.")]),
    ],
)
def test_an_invalid_update_names_the_field(status, note, errors):
    with pytest.raises(Invalid) as refused:
        validate_update(status, note)
    assert refused.value.errors == errors


# --- assigning and changing --------------------------------------------------------------------


def test_assigning_starts_the_clock_and_the_history():
    new = NewTask(PartnerType.INSPECTION, "Home inspection report", "Hill Country Inspections", 168)
    task = assign(new, transaction_id="t-1", address="12 Harbour St", by="u-casey", now=NOW)
    assert (task.transaction_id, task.address) == ("t-1", "12 Harbour St")
    assert (task.partner_type, task.title) == (PartnerType.INSPECTION, "Home inspection report")
    assert (task.company, task.sla_hours) == ("Hill Country Inspections", 168)
    assert (task.created_at, task.due_at) == (NOW, datetime(2027, 1, 12, 10, 0, tzinfo=UTC))
    assert task.status is TaskStatus.ASSIGNED
    assert task.history == (StatusChange(TaskStatus.ASSIGNED, None, "u-casey", NOW),)
    again = assign(new, transaction_id="t-1", address="12 Harbour St", by="u-casey", now=NOW)
    assert again.id != task.id


CHANGES = [s for s in TaskStatus if s is not TaskStatus.ASSIGNED]


@pytest.mark.parametrize(("before", "after"), list(product(OPEN, CHANGES)))
def test_an_open_task_moves_to_any_status_with_a_note(before, after):
    task = task_with(before)
    later = NOW + timedelta(hours=1)
    changed = change_status(task, after, "A note", by="u-lee", now=later)
    assert changed.status is after
    assert changed.history == (StatusChange(after, "A note", "u-lee", later), *task.history)
    assert task.status is before  # the change is a new value


@pytest.mark.parametrize(("before", "after"), [(b, a) for b, a in product(OPEN, CHANGES) if b != a])
def test_an_open_task_moves_to_another_status_without_a_note(before, after):
    changed = change_status(task_with(before), after, None, by="u-lee", now=NOW)
    assert changed.history[0] == StatusChange(after, None, "u-lee", NOW)


@pytest.mark.parametrize("status", [s for s in CHANGES if s is not TaskStatus.DONE])
def test_the_same_status_needs_a_note(status):
    with pytest.raises(Refused) as refused:
        change_status(task_with(status), status, None, by="u-lee", now=NOW)
    assert str(refused.value) == "The task already has this status."


@pytest.mark.parametrize(("after", "note"), list(product(CHANGES, [None, "A note"])))
def test_done_is_final(after, note):
    with pytest.raises(Refused) as refused:
        change_status(task_with(TaskStatus.DONE), after, note, by="u-lee", now=NOW)
    assert str(refused.value) == "This task is already done."


TRANSACTION = "5d1c2b3a-0000-4000-8000-00000000abcd"


@pytest.mark.parametrize(
    ("given", "key"),
    [
        (TRANSACTION, TRANSACTION),
        (TRANSACTION.upper(), TRANSACTION),
        ("5D1C2B3A-0000-4000-8000-00000000aBcD", TRANSACTION),
        ("T-1", "T-1"),
        ("5D1C2B3A00004000800000000000ABCD", "5D1C2B3A00004000800000000000ABCD"),
        (f"{{{TRANSACTION.upper()}}}", f"{{{TRANSACTION.upper()}}}"),
        ("", ""),
        (None, None),
    ],
)
def test_a_transaction_id_is_compared_in_transaction_gos_spelling(given, key):
    assert transaction_key(given) == key


def test_labels_are_in_sentence_case():
    assert [label(p) for p in PartnerType] == [
        "Escrow",
        "Title",
        "Mortgage",
        "Inspection",
        "Appraisal",
    ]
    assert [label(s) for s in TaskStatus] == [
        "Assigned",
        "In progress",
        "Blocked",
        "Escalated",
        "Done",
    ]
