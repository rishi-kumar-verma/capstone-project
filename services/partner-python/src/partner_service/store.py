"""Keeps partner tasks in the service's own schema (the role's search_path selects it).

Each change and its audit event are saved in one database transaction (ADR-009). A call opens one
connection of its own, and gives up on connecting after two seconds.
"""

import uuid
from collections import defaultdict
from collections.abc import Callable
from datetime import UTC, datetime

import psycopg

from brokerflow_observability.audit import Event, record
from partner_service.domain import (
    DUE_SOON_WINDOW,
    PartnerType,
    StatusChange,
    Task,
    TaskHealth,
    TaskStatus,
    transaction_key,
)

_TASKS = """SELECT id::text, transaction_id, address, partner_type, title, company, sla_hours,
    due_at, created_at FROM partner_tasks"""

# The health of an open task, as Task.health works it out; test_store.py holds the two together.
_OPEN = """status <> 'done'
    AND (%(partner_type)s::text IS NULL OR partner_type = %(partner_type)s)
    AND (%(health)s::text IS NULL OR %(health)s = CASE
        WHEN due_at < %(now)s THEN 'overdue'
        WHEN due_at <= %(soon)s THEN 'due_soon'
        ELSE 'on_track' END)"""


class TaskNotFound(Exception):  # noqa: N818 - reads as the answer it becomes
    """There is no such task, or it belongs to another transaction."""


class Store:
    def __init__(self, database_url: str | None) -> None:
        self._url = database_url

    def create(self, task: Task, request_id: str, event: Event) -> tuple[Task, bool]:
        """Saves a new task and its event, and returns it with True. When request_id was used
        before, saves nothing and returns that request's task with False."""
        with psycopg.connect(self._url, connect_timeout=2) as conn:
            # When another request holds this id in an open transaction, the insert waits for it,
            # so two copies of one request never both save a task.
            saved = conn.execute(
                """INSERT INTO partner_tasks (id, request_id, transaction_id, address,
                    partner_type, title, company, sla_hours, due_at, created_at, status)
                VALUES (%s, NULLIF(%s, ''), %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (request_id) DO NOTHING""",
                (
                    task.id,
                    request_id,
                    task.transaction_id,
                    task.address,
                    task.partner_type,
                    task.title,
                    task.company,
                    task.sla_hours,
                    task.due_at,
                    task.created_at,
                    task.status,
                ),
            ).rowcount
            if not saved:
                return _read(conn, f"{_TASKS} WHERE request_id = %s", (request_id,))[0], False
            _add_status(conn, task)
            record(conn, event)
        return task, True

    def for_request(self, request_id: str) -> Task | None:
        """The task that request_id saved, if any."""
        if not request_id:
            return None
        with _snapshot(self._url) as conn:
            found = _read(conn, f"{_TASKS} WHERE request_id = %s", (request_id,))
        return found[0] if found else None

    def for_transaction(self, transaction_id: str) -> list[Task]:
        """A transaction's tasks, oldest first."""
        with _snapshot(self._url) as conn:
            return _read(
                conn,
                f"{_TASKS} WHERE transaction_id = %s ORDER BY created_at, id",
                (transaction_key(transaction_id),),
            )

    def update(
        self, transaction_id: str, task_id: str, change: Callable[[Task], tuple[Task, Event]]
    ) -> Task:
        """Locks the task and lets change add a status to it, then saves the status and change's
        event. An exception from change saves nothing and reaches the caller as it is."""
        try:
            key = uuid.UUID(task_id or "")
        except ValueError:
            raise TaskNotFound from None
        with psycopg.connect(self._url, connect_timeout=2) as conn:
            found = _read(conn, f"{_TASKS} WHERE id = %s FOR UPDATE", (key,))
            if not found or found[0].transaction_id != transaction_key(transaction_id):
                raise TaskNotFound
            changed, event = change(found[0])
            conn.execute(
                "UPDATE partner_tasks SET status = %s WHERE id = %s", (changed.status, key)
            )
            _add_status(conn, changed)
            record(conn, event)
        return changed

    def open_tasks(
        self,
        now: datetime,
        *,
        partner_type: PartnerType | None = None,
        health: TaskHealth | None = None,
        page: int,
        size: int,
    ) -> tuple[list[Task], int]:
        """One page (from 1) of the tasks that are not done, soonest due first, and how many match
        in all."""
        params = {
            "partner_type": partner_type,
            "health": health,
            "now": now,
            "soon": now + DUE_SOON_WINDOW,
            "limit": size,
            "offset": (page - 1) * size,
        }
        with _snapshot(self._url) as conn:
            count = f"SELECT count(*) FROM partner_tasks WHERE {_OPEN}"  # noqa: S608 - constants
            total = conn.execute(count, params).fetchone()[0]
            tasks = _read(
                conn,
                f"{_TASKS} WHERE {_OPEN} ORDER BY due_at, id LIMIT %(limit)s OFFSET %(offset)s",
                params,
            )
        return tasks, total


def _snapshot(database_url: str | None) -> psycopg.Connection:
    """A connection whose queries all see the data of one moment, so a page agrees with its total
    and a task with its history."""
    conn = psycopg.connect(database_url, connect_timeout=2)
    conn.isolation_level = psycopg.IsolationLevel.REPEATABLE_READ
    return conn


def _read(conn: psycopg.Connection, query: str, params) -> list[Task]:
    """The tasks a query over _TASKS finds, each with its history."""
    rows = conn.execute(query, params).fetchall()
    history = defaultdict(list)
    # By id, not by time: ids follow the order of the changes, while clocks may differ.
    for task_id, status, note, recorded_by, recorded_at in conn.execute(
        """SELECT task_id::text, status, note, recorded_by, recorded_at FROM partner_status
        WHERE task_id = ANY(%s::uuid[]) ORDER BY id DESC""",
        ([row[0] for row in rows],),
    ):
        history[task_id].append(
            StatusChange(TaskStatus(status), note, recorded_by, recorded_at.astimezone(UTC))
        )
    return [
        Task(
            id=row[0],
            transaction_id=row[1],
            address=row[2],
            partner_type=PartnerType(row[3]),
            title=row[4],
            company=row[5],
            sla_hours=row[6],
            due_at=row[7].astimezone(UTC),
            created_at=row[8].astimezone(UTC),
            history=tuple(history[row[0]]),
        )
        for row in rows
    ]


def _add_status(conn: psycopg.Connection, task: Task) -> None:
    """Saves the newest entry of the task's history."""
    newest = task.history[0]
    conn.execute(
        """INSERT INTO partner_status (task_id, status, note, recorded_by, recorded_at)
        VALUES (%s, %s, %s, %s, %s)""",
        (task.id, newest.status, newest.note, newest.recorded_by, newest.recorded_at),
    )
