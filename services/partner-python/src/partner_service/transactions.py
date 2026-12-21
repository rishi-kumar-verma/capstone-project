"""Reads transactions from transaction-go, which owns them (ADR-010)."""

import logging
from collections.abc import Callable

from brokerflow_contracts.common.ttypes import RequestContext, Unavailable
from brokerflow_contracts.transaction import TransactionService
from brokerflow_contracts.transaction.ttypes import Transaction
from brokerflow_observability import ThriftCaller, dependency_error

log = logging.getLogger("brokerflow.partner")

ReadTransaction = Callable[[RequestContext, str], Transaction]


def transaction_reader(url: str, timeout_seconds: float = 2.0) -> ReadTransaction:
    """Returns a function that reads one transaction with the caller's context, and so under their
    scope. It raises common.NotFound, or common.Unavailable when transaction-go does not answer."""
    caller = ThriftCaller(url, TransactionService.Client, timeout_seconds)

    def read(rc: RequestContext, transaction_id: str) -> Transaction:
        try:
            return caller.call("getTransaction", rc, transaction_id)
        except Exception as error:  # noqa: BLE001 - dependency_error sorts them
            answer = dependency_error("transaction-go", error)
            if isinstance(answer, Unavailable):
                log.warning("transaction-go did not answer: %r", error)
            raise answer from None

    return read
