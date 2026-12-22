import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from brokerflow_contracts.common.ttypes import RequestContext
from brokerflow_observability.audit import Event, new_event, record
from partner_service import store as store_module
from partner_service.domain import (
    NewTask,
    PartnerType,
    Refused,
    StatusChange,
    Task,
    TaskHealth,
    TaskStatus,
    assign,
    change_status,
)
from partner_service.store import TaskNotFound

NOW = datetime(2027, 1, 5, 10, 0, 0, 123456, tzinfo=UTC)
HOUR = timedelta(hours=1)
RC = RequestContext(requestId="req-1", userId="u-casey", role="coordinator")


def a_task(
    title="Title search",
    *,
    transaction_id="t-1",
    partner_type=PartnerType.TITLE,
    sla_hours=240,
    now=NOW,
) -> Task:
    new = NewTask(partner_type, title, "Lone Star Title", sla_hours)
    address = "12 Harbour St, Austin, TX 78701"
    return assign(new, transaction_id=transaction_id, address=address, by="u-casey", now=now)


def an_event(task: Task, action="partner.assign") -> Event:
    return new_event(
        RC,
        NOW,
        source="partner-python",
        action=action,
        resource_type="transaction",
        resource_id=task.transaction_id,
        details={"task": task.title},
    )


def add(store, *tasks: Task) -> None:
    for task in tasks:
        store.create(task, "", an_event(task))


def to(status: TaskStatus, note=None, now=NOW + HOUR):
    """A change for Store.update."""

    def change(task: Task) -> tuple[Task, Event]:
        changed = change_status(task, status, note, by="u-lee", now=now)
        return changed, an_event(task, "partner.update")

    return change


def counts(database) -> tuple[int, int, int]:
    """How many tasks, status rows and audit events there are."""
    return database.execute(
        "SELECT (SELECT count(*) FROM partner_tasks), (SELECT count(*) FROM partner_status),"
        " (SELECT count(*) FROM audit_outbox)"
    ).fetchone()


def wait_for_a_blocked_query(database) -> None:
    """Returns once some connection waits for another one's lock."""
    deadline = time.monotonic() + 10
    waiting = "SELECT count(*) FROM pg_locks WHERE NOT granted"
    while database.execute(waiting).fetchone() == (0,):
        assert time.monotonic() < deadline, "no query is waiting for a lock"
        time.sleep(0.01)


# --- create ------------------------------------------------------------------------------------


def test_a_new_task_is_saved_with_its_first_status_and_its_event(store, database):
    task = a_task()
    assert store.create(task, "req-1", an_event(task)) == (task, True)
    assert store.for_transaction("t-1") == [task]
    assert store.for_transaction("t-1")[0].due_at.tzinfo is UTC
    assert counts(database) == (1, 1, 1)
    assert database.execute(
        "SELECT action, resource_type, resource_id, details, request_id FROM audit_outbox"
    ).fetchone() == ("partner.assign", "transaction", "t-1", {"task": "Title search"}, "req-1")


def test_a_used_request_id_returns_its_task_and_saves_nothing(store, database):
    first, second = a_task(), a_task("Another title", transaction_id="t-2")
    store.create(first, "req-1", an_event(first))
    assert store.create(second, "req-1", an_event(second)) == (first, False)
    assert counts(database) == (1, 1, 1)


def test_a_request_ids_task_is_found(store):
    task, other = a_task(), a_task("Another title", transaction_id="t-2")
    store.create(task, "req-1", an_event(task))
    add(store, other)
    assert store.for_request("req-1") == task
    assert store.for_request("req-2") is None
    assert store.for_request("") is None


def test_tasks_without_a_request_id_are_all_saved(store, database):
    add(store, a_task("One"), a_task("Two"))
    assert counts(database) == (2, 2, 2)


@pytest.mark.parametrize("first_commits", [True, False])
def test_two_requests_with_one_id_race_to_one_task(store, database, monkeypatch, first_commits):
    first, second = a_task("First"), a_task("Second")
    saved, finish = threading.Event(), threading.Event()

    def hold_the_first(conn, event):
        """Keeps the first request's transaction open, with its rows in, until finish is set."""
        record(conn, event)
        if event.details["task"] == "First":
            saved.set()
            assert finish.wait(10)
            if not first_commits:
                raise ConnectionError("lost the database")

    monkeypatch.setattr(store_module, "record", hold_the_first)
    with ThreadPoolExecutor() as pool:
        one = pool.submit(store.create, first, "req-1", an_event(first))
        assert saved.wait(10)
        two = pool.submit(store.create, second, "req-1", an_event(second))
        try:
            wait_for_a_blocked_query(database)
        finally:
            finish.set()
        if first_commits:
            assert one.result(10) == (first, True)
            assert two.result(10) == (first, False)
        else:
            assert isinstance(one.exception(10), ConnectionError)
            assert two.result(10) == (second, True)
    assert counts(database) == (1, 1, 1)


def test_a_task_whose_event_cannot_be_saved_is_not_saved_either(store, database):
    task = a_task()
    with pytest.raises(psycopg.errors.NotNullViolation):
        store.create(task, "req-1", replace(an_event(task), action=None))
    assert counts(database) == (0, 0, 0)


# --- for_transaction ---------------------------------------------------------------------------


def test_a_transactions_tasks_come_oldest_first(store):
    newer, older = a_task("Newer", now=NOW + HOUR), a_task("Older")
    add(store, newer, older, a_task("Elsewhere", transaction_id="t-2"))
    assert store.for_transaction("t-1") == [older, newer]
    assert store.for_transaction("t-3") == []


TRANSACTION = "5d1c2b3a-0000-4000-8000-00000000abcd"


def test_a_transaction_id_finds_its_tasks_in_capitals_too(store):
    task = a_task(transaction_id=TRANSACTION)
    add(store, task, a_task())
    assert store.for_transaction(TRANSACTION.upper()) == [task]
    # Only UUIDs: transaction-go spells no other id.
    assert store.for_transaction("T-1") == []


# --- update ------------------------------------------------------------------------------------


def test_an_update_adds_to_the_history_and_saves_its_event(store, database):
    task = a_task()
    add(store, task)
    changed = store.update("t-1", task.id, to(TaskStatus.BLOCKED, "Waiting for the seller"))
    blocked = StatusChange(TaskStatus.BLOCKED, "Waiting for the seller", "u-lee", NOW + HOUR)
    assert changed == replace(task, history=(blocked, *task.history))
    assert store.for_transaction("t-1") == [changed]
    assert database.execute("SELECT status FROM partner_tasks").fetchall() == [("blocked",)]
    assert counts(database) == (1, 2, 2)


def test_the_last_update_is_the_current_status_whatever_its_time(store):
    # Two replicas' clocks may differ, and a request may wait for the lock.
    task = a_task()
    add(store, task)
    store.update("t-1", task.id, to(TaskStatus.IN_PROGRESS))
    store.update("t-1", task.id, to(TaskStatus.DONE, now=NOW - HOUR))
    statuses = [change.status for change in store.for_transaction("t-1")[0].history]
    assert statuses == [TaskStatus.DONE, TaskStatus.IN_PROGRESS, TaskStatus.ASSIGNED]


def test_a_refused_update_saves_nothing(store, database):
    task = a_task()
    add(store, task)
    store.update("t-1", task.id, to(TaskStatus.DONE))
    with pytest.raises(Refused):
        store.update("t-1", task.id, to(TaskStatus.BLOCKED, "Too late"))
    assert store.for_transaction("t-1")[0].status is TaskStatus.DONE
    assert counts(database) == (1, 2, 2)


@pytest.mark.parametrize(
    ("transaction_id", "task_id"),
    [
        ("t-1", str(uuid.uuid4())),
        ("t-1", "not-a-uuid"),
        ("t-1", ""),
        ("t-1", None),
        ("t-2", "the task's id"),
        ("t-1\x00", "the task's id"),
        (None, "the task's id"),
    ],
)
def test_an_update_of_an_unknown_task_is_not_found(store, database, transaction_id, task_id):
    task = a_task()
    add(store, task)
    with pytest.raises(TaskNotFound):
        store.update(
            transaction_id,
            task.id if task_id == "the task's id" else task_id,
            to(TaskStatus.DONE),
        )
    assert counts(database) == (1, 1, 1)


def test_an_update_finds_the_task_with_its_transaction_id_in_capitals(store):
    task, other = a_task(transaction_id=TRANSACTION), a_task()
    add(store, task, other)
    changed = store.update(TRANSACTION.upper(), task.id, to(TaskStatus.DONE))
    assert changed.status is TaskStatus.DONE
    with pytest.raises(TaskNotFound):
        store.update("T-1", other.id, to(TaskStatus.DONE))


def test_updates_of_one_task_wait_for_each_other(store, database):
    task = a_task()
    add(store, task)
    with ThreadPoolExecutor() as pool:

        def finish_while_another_waits(locked: Task) -> tuple[Task, Event]:
            nonlocal other
            other = pool.submit(store.update, "t-1", task.id, to(TaskStatus.BLOCKED, "Late"))
            wait_for_a_blocked_query(database)
            return to(TaskStatus.DONE)(locked)

        other = None
        store.update("t-1", task.id, finish_while_another_waits)
        assert isinstance(other.exception(10), Refused)  # it saw the task done
    assert counts(database) == (1, 2, 2)


# --- connecting --------------------------------------------------------------------------------


def test_every_call_gives_up_connecting_after_two_seconds(monkeypatch):
    timeouts = []

    def connect(url, **options):
        timeouts.append(options.get("connect_timeout"))
        raise psycopg.OperationalError("no database")

    monkeypatch.setattr(store_module.psycopg, "connect", connect)
    store, task = store_module.Store("postgresql://nowhere/partner"), a_task()
    for call in (
        lambda: store.create(task, "req-1", an_event(task)),
        lambda: store.for_request("req-1"),
        lambda: store.for_transaction("t-1"),
        lambda: store.update("t-1", task.id, to(TaskStatus.DONE)),
        lambda: store.open_tasks(NOW, page=1, size=20),
    ):
        with pytest.raises(psycopg.OperationalError):
            call()
    assert timeouts == [2] * 5


# --- open_tasks --------------------------------------------------------------------------------


def titles(tasks: list[Task]) -> list[str]:
    return [t.title for t in tasks]


def test_open_tasks_come_soonest_due_first_without_the_done_ones(store):
    done = a_task("Done", sla_hours=1)
    add(
        store,
        a_task("Later", sla_hours=72),
        a_task("Sooner", sla_hours=48, transaction_id="t-2"),
        done,
    )
    store.update("t-1", done.id, to(TaskStatus.DONE))
    tasks, total = store.open_tasks(NOW, page=1, size=20)
    assert (titles(tasks), total) == (["Sooner", "Later"], 2)


def test_open_tasks_are_paged(store):
    add(store, *(a_task(f"Due in {hours}", sla_hours=hours) for hours in (30, 10, 20)))
    first, total = store.open_tasks(NOW, page=1, size=2)
    second, _ = store.open_tasks(NOW, page=2, size=2)
    assert (titles(first), total) == (["Due in 10", "Due in 20"], 3)
    assert titles(second) == ["Due in 30"]
    assert store.open_tasks(NOW, page=2**31 - 1, size=100) == ([], 3)


def test_open_tasks_with_one_due_time_keep_their_order_across_pages(store):
    tasks = [a_task(f"Task {i}") for i in range(5)]
    add(store, *tasks)
    pages = [store.open_tasks(NOW, page=page, size=1)[0][0].id for page in range(1, 6)]
    assert pages == sorted(t.id for t in tasks)


def test_open_tasks_of_one_partner_type(store):
    add(store, a_task("Title"), a_task("Loan", partner_type=PartnerType.MORTGAGE))
    tasks, total = store.open_tasks(NOW, partner_type=PartnerType.MORTGAGE, page=1, size=20)
    assert (titles(tasks), total) == (["Loan"], 1)


def test_the_health_filter_agrees_with_the_domain_at_its_boundaries(store):
    due = a_task(sla_hours=24).due_at
    add(store, a_task(sla_hours=24))
    microsecond, day = timedelta(microseconds=1), timedelta(hours=24)
    for now in (
        due - day - microsecond,
        due - day,
        due - day + microsecond,
        due - microsecond,
        due,
        due + microsecond,
    ):
        found = [h for h in TaskHealth if store.open_tasks(now, health=h, page=1, size=1)[1] == 1]
        assert found == [store.for_transaction("t-1")[0].health(now)], now


def test_the_filters_combine(store):
    add(
        store,
        a_task("Late loan", partner_type=PartnerType.MORTGAGE, sla_hours=1),
        a_task("Early loan", partner_type=PartnerType.MORTGAGE, sla_hours=240),
        a_task("Late title", sla_hours=1),
    )
    tasks, total = store.open_tasks(
        NOW + 2 * HOUR,
        partner_type=PartnerType.MORTGAGE,
        health=TaskHealth.OVERDUE,
        page=1,
        size=20,
    )
    assert (titles(tasks), total) == (["Late loan"], 1)
