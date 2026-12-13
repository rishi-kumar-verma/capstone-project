"""Implements the generated ComplianceService Thrift interface.

First pass: health only. Business operations are added to
contracts/thrift/compliance.thrift first, then regenerated.
"""

import os

from brokerflow_observability import health_status
from compliance_documents import SERVICE_NAME


class Handler:
    def __init__(self, ready=None) -> None:
        self._ready = ready
        self._version = os.environ.get("SERVICE_VERSION", "dev")

    def health(self):
        return health_status(SERVICE_NAME, self._version, self._ready)
