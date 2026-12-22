import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from brokerflow_contracts.common.ttypes import (
    Conflict,
    NotFound,
    PageInfo,
    PageRequest,
    RequestContext,
    Unavailable,
    ValidationError,
)
from brokerflow_contracts.partner import PartnerService
from brokerflow_contracts.partner.ttypes import (
    AssignTaskRequest,
    PartnerType,
    StatusChange,
    TaskFilter,
    TaskHealth,
    TaskStatus,
    UpdateTaskRequest,
)
from brokerflow_contracts.transaction.ttypes import Transaction, TransactionStatus
from brokerflow_observability.testing import thrift_call
from partner_service.app import build_app

START = datetime(2027, 1, 5, 10, 0, 0, 123456, tzinfo=UTC)
ADDRESS = "12 Harbour St, Austin, TX 78701"
UNKNOWN_ID = "0b0e8c52-0000-4000-8000-000000000001"
TRANSACTION = "5d1c2b3a-0000-4000-8000-00000000abcd"


def caller(request_id="req-1", *, user="u-casey", scope="all") -> RequestContext:
    return RequestContext(
        requestId=request_id, userId=user, role="coordinator", correlationId="corr-1", scope=scope
    )


def title_task(**changes) -> AssignTaskRequest:
    fields = {
        "transactionId": "t-1",
        "partnerType": PartnerType.TITLE,
        "title": "Title search and commitment",
        "company": "Lone Star Title",
        "slaHours": 240,
    }
    return AssignTaskRequest(**{**fields, **changes})


def unavailable() -> Unavailable:
    return Unavailable(message="did not answer", dependency="transaction-go")


class FakeTransactions:
    """transaction-go's transactions, by id. `error` stands for one that does not answer."""

    def __init__(self):
        self.statuses = {"t-1": TransactionStatus.ACTIVE, "t-2": TransactionStatus.ACTIVE}
        self.error: Exception | None = None
        self.barrier: threading.Barrier | None = None  # holds each answer until all have asked
        self.calls: list[tuple[RequestContext, str]] = []

    def __call__(self, rc, transaction_id):
        self.calls.append((rc, transaction_id))
        if self.barrier:
            self.barrier.wait()
        if self.error:
            raise self.error
        # Like transaction-go, find an id written in capitals too and answer with the real one.
        found = transaction_id.lower()
        if found not in self.statuses:
            raise NotFound(message=f"transaction {transaction_id} not found")
        return Transaction(id=found, propertyAddress=ADDRESS, status=self.statuses[found])


class Clock:
    def __init__(self):
        self.now = START

    def __call__(self):
        return self.now


@pytest.fixture
def transactions():
    return FakeTransactions()


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def call(store, partner_url, transactions, clock):
    """call("assignTask", rc, req) sends one Thrift call to the app over the real store."""
    app = build_app(partner_url, read_transaction=transactions, now=clock)

    def send(method, *args):
        return thrift_call(TestClient(app), PartnerService.Client, method, *args)

    return send


@pytest.fixture
def events(database):
    """Reads the saved audit events, oldest first."""

    def read():
        return database.execute(
            "SELECT action, details, resource_type, resource_id, source, actor_id, role,"
            " request_id, correlation_id, occurred_at FROM audit_outbox ORDER BY occurred_at"
        ).fetchall()

    return read


# --- assignTask --------------------------------------------------------------------------------


def test_an_assigned_task_is_answered_and_listed(call, transactions):
    task = call("assignTask", caller(), title_task(title="  Title search ", company=" LST "))
    assert (task.transactionId, task.address) == ("t-1", ADDRESS)
    assert (task.partnerType, task.title, task.company) == (
        PartnerType.TITLE,
        "Title search",
        "LST",
    )
    assert (task.slaHours, task.createdAt) == (240, "2027-01-05T10:00:00Z")
    assert task.dueAt == "2027-01-15T10:00:00Z"
    assert (task.status, task.health) == (TaskStatus.ASSIGNED, TaskHealth.ON_TRACK)
    assert task.history == [
        StatusChange(
            status=TaskStatus.ASSIGNED, recordedBy="u-casey", recordedAt="2027-01-05T10:00:00Z"
        )
    ]
    assert transactions.calls == [(caller(), "t-1")]
    assert call("listTasks", caller(), "t-1") == [task]
    assert call("listTasks", caller(), "t-2") == []


def test_the_task_keeps_transaction_gos_spelling_of_the_id(call):
    assert call("assignTask", caller(), title_task(transactionId="T-1")).transactionId == "t-1"


def test_assigning_is_recorded_for_the_transactions_activity(call, events):
    call("assignTask", caller(), title_task())
    details = {
        "partner": "Title",
        "task": "Title search and commitment",
        "company": "Lone Star Title",
        "due": "2027-01-15T10:00:00Z",
    }
    assert events() == [
        (
            "partner.assign",
            details,
            "transaction",
            "t-1",
            "partner-python",
            "u-casey",
            "coordinator",
            "req-1",
            "corr-1",
            START,
        )
    ]


@pytest.mark.parametrize(
    ("partner_type", "name"),
    [
        (PartnerType.ESCROW, "Escrow"),
        (PartnerType.TITLE, "Title"),
        (PartnerType.MORTGAGE, "Mortgage"),
        (PartnerType.INSPECTION, "Inspection"),
        (PartnerType.APPRAISAL, "Appraisal"),
    ],
)
def test_every_partner_type_can_be_given_a_task(call, events, partner_type, name):
    task = call("assignTask", caller(), title_task(partnerType=partner_type))
    assert task.partnerType == partner_type
    assert events()[0][1]["partner"] == name


@pytest.mark.parametrize("unknown", [0, 99])
def test_an_invalid_task_names_its_fields_before_any_other_call(call, transactions, unknown):
    with pytest.raises(ValidationError) as refused:
        call(
            "assignTask",
            caller(),
            title_task(partnerType=unknown, title=" ", company="", slaHours=0),
        )
    assert refused.value.message == "partner task is invalid"
    assert [(f.field, f.message) for f in refused.value.fields] == [
        ("partnerType", "Choose a partner type."),
        ("title", "Enter what the partner should do."),
        ("company", "Enter the partner's company."),
        ("slaHours", "Use a whole number of hours from 1 to 2,160."),
    ]
    assert transactions.calls == []


def test_a_task_needs_a_transaction_the_caller_can_read(call, events):
    with pytest.raises(NotFound) as refused:
        call("assignTask", caller(), title_task(transactionId="t-9"))
    assert refused.value.message == "transaction not found"
    assert events() == []


@pytest.mark.parametrize("status", [TransactionStatus.CLOSED, TransactionStatus.CANCELLED])
def test_a_task_needs_an_active_transaction(call, transactions, events, status):
    transactions.statuses["t-1"] = status
    with pytest.raises(Conflict) as refused:
        call("assignTask", caller(), title_task())
    assert refused.value.message == "Tasks can be assigned only while the transaction is active."
    assert call("listTasks", caller(), "t-1") == []
    assert events() == []


def test_no_task_is_assigned_while_transaction_go_does_not_answer(call, transactions):
    transactions.error = Unavailable(message="did not answer", dependency="transaction-go")
    with pytest.raises(Unavailable) as refused:
        call("assignTask", caller(), title_task())
    assert refused.value.dependency == "transaction-go"
    assert call("listTasks", caller(), "t-1") == []


def test_a_repeated_request_returns_its_task(call, events):
    first = call("assignTask", caller("req-1"), title_task())
    assert call("assignTask", caller("req-1"), title_task()) == first
    assert call("listTasks", caller(), "t-1") == [first]
    assert len(events()) == 1
    assert call("assignTask", caller("req-2"), title_task()).id != first.id


@pytest.mark.parametrize(
    "meanwhile",
    [
        lambda transactions: transactions.statuses.update({"t-1": TransactionStatus.CLOSED}),
        lambda transactions: setattr(transactions, "error", unavailable()),
    ],
    ids=["the sale closed", "transaction-go does not answer"],
)
def test_a_retry_after_a_lost_answer_returns_its_task(call, transactions, events, meanwhile):
    first = call("assignTask", caller("req-1"), title_task())
    meanwhile(transactions)
    assert call("assignTask", caller("req-1"), title_task()) == first
    assert len(transactions.calls) == 1
    assert len(events()) == 1


def test_a_request_id_used_for_another_transaction_is_refused(call, transactions):
    call("assignTask", caller("req-1"), title_task())
    transactions.error = unavailable()
    with pytest.raises(Conflict) as refused:
        call("assignTask", caller("req-1"), title_task(transactionId="t-2"))
    assert refused.value.message == "request id already used"
    assert len(transactions.calls) == 1  # refused before asking transaction-go
    assert call("listTasks", caller(), "t-2") == []


def test_a_transaction_id_in_capitals_is_the_same_transaction(call, transactions):
    transactions.statuses[TRANSACTION] = TransactionStatus.ACTIVE
    capitals = title_task(transactionId=TRANSACTION.upper())
    task = call("assignTask", caller("req-1"), capitals)
    assert task.transactionId == TRANSACTION
    assert call("assignTask", caller("req-1"), capitals) == task
    assert call("listTasks", caller(), TRANSACTION.upper()) == [task]
    done = update(task, TaskStatus.DONE, transactionId=TRANSACTION.upper())
    assert call("updateTask", caller(), done).status == TaskStatus.DONE


def test_control_characters_are_left_out_of_the_text(call):
    task = call("assignTask", caller(), title_task(title="Title\x00 search", company="LST\x07"))
    assert (task.title, task.company) == ("Title search", "LST")
    blocked = update(task, TaskStatus.BLOCKED, "Waiting\x00 for the survey")
    assert call("updateTask", caller(), blocked).history[0].note == "Waiting for the survey"


def test_two_copies_of_a_request_at_once_make_one_task(call, transactions, events):
    transactions.barrier = threading.Barrier(2, timeout=10)
    with ThreadPoolExecutor() as pool:
        copies = [pool.submit(call, "assignTask", caller("req-1"), title_task()) for _ in "ab"]
        answers = [copy.result(10) for copy in copies]
    [saved] = call("listTasks", caller(), "t-1")
    assert answers == [saved, saved]
    assert len(events()) == 1


def test_one_request_id_for_two_transactions_at_once_is_refused_once(call, transactions, events):
    transactions.barrier = threading.Barrier(2, timeout=10)
    with ThreadPoolExecutor() as pool:
        requests = [
            pool.submit(call, "assignTask", caller("req-1"), title_task(transactionId=t))
            for t in ("t-1", "t-2")
        ]
        [refused] = [r.exception(10) for r in requests if r.exception(10)]
    assert (type(refused), refused.message) == (Conflict, "request id already used")
    assert len(call("listTasks", caller(), "t-1") + call("listTasks", caller(), "t-2")) == 1
    assert len(events()) == 1


# --- updateTask --------------------------------------------------------------------------------


@pytest.fixture
def assigned(call):
    return call("assignTask", caller(), title_task())


def update(task, status, note=None, **changes) -> UpdateTaskRequest:
    fields = {"transactionId": task.transactionId, "taskId": task.id, "status": status}
    return UpdateTaskRequest(**{**fields, "note": note, **changes})


def test_an_update_is_answered_listed_and_recorded(call, clock, events, assigned):
    clock.now = START + timedelta(hours=239)
    lee = caller("req-2", user="u-lee")
    task = call("updateTask", lee, update(assigned, TaskStatus.BLOCKED, " Waiting for the survey "))
    assert (task.status, task.health) == (TaskStatus.BLOCKED, TaskHealth.DUE_SOON)
    assert task.history == [
        StatusChange(
            status=TaskStatus.BLOCKED,
            note="Waiting for the survey",
            recordedBy="u-lee",
            recordedAt="2027-01-15T09:00:00Z",
        ),
        *assigned.history,
    ]
    assert (task.id, task.createdAt, task.dueAt) == (
        assigned.id,
        assigned.createdAt,
        assigned.dueAt,
    )
    assert call("listTasks", caller(), "t-1") == [task]
    action, details, resource_type, resource_id, source, actor, *_ = events()[-1]
    assert (action, resource_type, resource_id) == ("partner.update", "transaction", "t-1")
    assert (source, actor) == ("partner-python", "u-lee")
    assert details == {
        "partner": "Title",
        "task": "Title search and commitment",
        "status": "Blocked",
        "note": "Waiting for the survey",
    }


@pytest.mark.parametrize(
    ("status", "name"),
    [
        (TaskStatus.IN_PROGRESS, "In progress"),
        (TaskStatus.BLOCKED, "Blocked"),
        (TaskStatus.ESCALATED, "Escalated"),
        (TaskStatus.DONE, "Done"),
    ],
)
def test_every_status_but_assigned_can_be_set(call, clock, events, assigned, status, name):
    clock.now = START + timedelta(hours=1)
    assert call("updateTask", caller(), update(assigned, status, "A note")).status == status
    assert events()[-1][1]["status"] == name


def test_an_update_without_a_note_records_none(call, clock, events, assigned):
    clock.now = START + timedelta(hours=1)
    task = call("updateTask", caller(), update(assigned, TaskStatus.IN_PROGRESS))
    assert task.history[0].note is None
    assert events()[-1][1] == {
        "partner": "Title",
        "task": "Title search and commitment",
        "status": "In progress",
    }


def test_done_is_final_and_does_not_need_transaction_go(call, transactions, assigned):
    transactions.error = Unavailable(message="did not answer", dependency="transaction-go")
    task = call("updateTask", caller(), update(assigned, TaskStatus.DONE))
    assert (task.status, task.health) == (TaskStatus.DONE, TaskHealth.COMPLETE)
    with pytest.raises(Conflict) as refused:
        call("updateTask", caller(), update(assigned, TaskStatus.ESCALATED, "Reopen it"))
    assert refused.value.message == "This task is already done."
    assert call("listTasks", caller(), "t-1") == [task]


def test_repeating_the_status_needs_a_note(call, assigned):
    call("updateTask", caller(), update(assigned, TaskStatus.IN_PROGRESS))
    with pytest.raises(Conflict) as refused:
        call("updateTask", caller(), update(assigned, TaskStatus.IN_PROGRESS))
    assert refused.value.message == "The task already has this status."
    task = call("updateTask", caller(), update(assigned, TaskStatus.IN_PROGRESS, "Half done"))
    assert [change.note for change in task.history] == ["Half done", None, None]


@pytest.mark.parametrize(
    ("status", "note", "field", "message"),
    [
        (TaskStatus.ASSIGNED, None, "status", "Choose In progress, Blocked, Escalated or Done."),
        (99, "A note", "status", "Choose In progress, Blocked, Escalated or Done."),
        (TaskStatus.BLOCKED, None, "note", "Say why in a note."),
        (TaskStatus.DONE, "x" * 501, "note", "Use at most 500 characters."),
    ],
)
def test_an_invalid_update_names_its_field(call, assigned, status, note, field, message):
    with pytest.raises(ValidationError) as refused:
        call("updateTask", caller(), update(assigned, status, note))
    assert [(f.field, f.message) for f in refused.value.fields] == [(field, message)]
    assert call("listTasks", caller(), "t-1") == [assigned]


@pytest.mark.parametrize(
    "changes",
    [
        {"taskId": UNKNOWN_ID},
        {"taskId": "not-a-uuid"},
        {"taskId": ""},
        {"transactionId": "t-2"},
        {"transactionId": ""},
    ],
)
def test_an_update_of_an_unknown_task_is_not_found(call, assigned, changes):
    with pytest.raises(NotFound) as refused:
        call("updateTask", caller(), update(assigned, TaskStatus.DONE, **changes))
    assert refused.value.message == "task not found"
    assert call("listTasks", caller(), "t-1") == [assigned]


# --- scope -------------------------------------------------------------------------------------


@pytest.mark.parametrize("scope", ["own", "office"])
def test_a_limited_scope_changes_nothing_and_lists_no_open_tasks(
    call, transactions, events, assigned, scope
):
    transactions.calls.clear()
    limited = caller("req-2", scope=scope)
    with pytest.raises(NotFound) as refused:
        call("assignTask", limited, title_task())
    assert refused.value.message == "transaction not found"
    with pytest.raises(NotFound) as refused:
        call("updateTask", limited, update(assigned, TaskStatus.DONE))
    assert refused.value.message == "task not found"
    open_tasks = call("listOpenTasks", limited, TaskFilter(), PageRequest())
    assert (open_tasks.items, open_tasks.page) == ([], PageInfo(page=1, pageSize=20, total=0))
    assert transactions.calls == []
    assert len(events()) == 1
    # The caller has read the transaction under its own scope, so its tasks are listed.
    assert call("listTasks", limited, "t-1") == [assigned]


@pytest.mark.parametrize("scope", [None, "", "all"])
def test_an_absent_or_full_scope_allows_everything(call, scope):
    rc = caller(scope=scope)
    task = call("assignTask", rc, title_task())
    assert call("listOpenTasks", rc, TaskFilter(), PageRequest()).items == [task]
    assert call("updateTask", rc, update(task, TaskStatus.DONE)).status == TaskStatus.DONE


# --- listOpenTasks -----------------------------------------------------------------------------


@pytest.fixture
def three_open(call):
    """Three open tasks on two transactions, due in 10, 30 and 50 hours, and a done one."""
    for number, (transaction, partner, hours) in enumerate(
        [
            ("t-1", PartnerType.MORTGAGE, 50),
            ("t-2", PartnerType.TITLE, 10),
            ("t-1", PartnerType.TITLE, 30),
            ("t-1", PartnerType.ESCROW, 5),
        ]
    ):
        task = call(
            "assignTask",
            caller(f"req-{number}"),
            title_task(transactionId=transaction, partnerType=partner, slaHours=hours),
        )
    call("updateTask", caller(), update(task, TaskStatus.DONE))


def test_open_tasks_come_from_every_transaction_soonest_due_first(call, three_open):
    page = call("listOpenTasks", caller(), TaskFilter(), PageRequest())
    assert [(t.transactionId, t.slaHours) for t in page.items] == [
        ("t-2", 10),
        ("t-1", 30),
        ("t-1", 50),
    ]
    assert page.page == PageInfo(page=1, pageSize=20, total=3)


@pytest.mark.parametrize(
    ("task_filter", "hours"),
    [
        (TaskFilter(partnerType=PartnerType.TITLE), [10, 30]),
        (TaskFilter(health=TaskHealth.ON_TRACK), [50]),
        (TaskFilter(health=TaskHealth.DUE_SOON), [30]),
        (TaskFilter(health=TaskHealth.OVERDUE), [10]),
        (TaskFilter(partnerType=PartnerType.TITLE, health=TaskHealth.OVERDUE), [10]),
        (TaskFilter(partnerType=PartnerType.MORTGAGE, health=TaskHealth.OVERDUE), []),
        (TaskFilter(health=TaskHealth.COMPLETE), []),
        (TaskFilter(partnerType=99), []),
        (TaskFilter(health=99), []),
        (None, [10, 30, 50]),
    ],
)
def test_open_tasks_are_filtered(call, clock, three_open, task_filter, hours):
    clock.now = START + timedelta(hours=20)
    page = call("listOpenTasks", caller(), task_filter, PageRequest())
    assert [t.slaHours for t in page.items] == hours
    assert page.page.total == len(hours)


@pytest.mark.parametrize(
    ("asked", "answered", "hours"),
    [
        (PageRequest(page=2, pageSize=2), (2, 2), [50]),
        (PageRequest(page=0, pageSize=0), (1, 1), [10]),
        (PageRequest(page=-5, pageSize=-5), (1, 1), [10]),
        (PageRequest(page=1, pageSize=101), (1, 100), [10, 30, 50]),
        (PageRequest(page=9, pageSize=20), (9, 20), []),
        (None, (1, 20), [10, 30, 50]),
    ],
)
def test_page_numbers_are_kept_within_limits(call, three_open, asked, answered, hours):
    page = call("listOpenTasks", caller(), TaskFilter(), asked)
    assert (page.page.page, page.page.pageSize, page.page.total) == (*answered, 3)
    assert [t.slaHours for t in page.items] == hours


# --- calls that lack something -----------------------------------------------------------------


def test_a_call_without_a_request_or_a_caller_is_still_answered(call, database):
    with pytest.raises(ValidationError):
        call("assignTask", caller(), None)
    with pytest.raises(ValidationError):
        call("updateTask", caller(), None)
    task = call("assignTask", None, title_task())
    assert task.history[0].recordedBy == "unknown"
    assert database.execute("SELECT request_id FROM partner_tasks").fetchall() == [(None,)]
