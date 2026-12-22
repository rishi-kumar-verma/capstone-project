import socket

import pytest

from brokerflow_contracts.common.ttypes import NotFound, RequestContext, Unavailable
from brokerflow_contracts.transaction import TransactionService
from brokerflow_contracts.transaction.ttypes import Transaction, TransactionStatus
from partner_service.transactions import transaction_reader

RC = RequestContext(
    requestId="req-1", userId="u-casey", role="coordinator", email="c@example.com", scope="all"
)


class TransactionGo:
    """transaction-go with one transaction, t-1. `seen` holds the callers it was sent."""

    def __init__(self):
        self.seen = []

    def getTransaction(self, rc, transaction_id):
        self.seen.append(rc)
        if transaction_id != "t-1":
            raise NotFound(message=f"transaction {transaction_id} not found")
        return Transaction(
            id="t-1", propertyAddress="12 Harbour St", status=TransactionStatus.ACTIVE
        )


def test_reads_a_transaction_under_the_callers_own_context(serve):
    transaction_go = TransactionGo()
    read = transaction_reader(serve(TransactionService.Processor(transaction_go)))
    transaction = read(RC, "t-1")
    assert (transaction.id, transaction.propertyAddress) == ("t-1", "12 Harbour St")
    assert transaction_go.seen == [RC]


def test_an_unknown_transaction_is_not_found(serve):
    read = transaction_reader(serve(TransactionService.Processor(TransactionGo())))
    with pytest.raises(NotFound):
        read(RC, "t-2")


def test_a_transaction_go_that_is_down_is_unavailable(caplog):
    with pytest.raises(Unavailable) as raised:
        transaction_reader("http://127.0.0.1:1/thrift", 0.1)(RC, "t-1")
    assert raised.value.dependency == "transaction-go"
    assert caplog.messages[0].startswith("transaction-go did not answer: ")


def test_a_transaction_go_that_never_answers_is_unavailable():
    with socket.create_server(("127.0.0.1", 0)) as silent:
        read = transaction_reader(f"http://127.0.0.1:{silent.getsockname()[1]}/thrift", 0.1)
        with pytest.raises(Unavailable):
            read(RC, "t-1")
