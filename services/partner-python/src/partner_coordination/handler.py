"""Implements the generated PartnerService Thrift interface.

First pass: health only. Business operations are added to
contracts/thrift/partner.thrift first, then regenerated.
"""

import os

from brokerflow_observability import health_status
from partner_coordination import SERVICE_NAME


class Handler:
    def __init__(self, ready=None) -> None:
        self._ready = ready
        self._version = os.environ.get("SERVICE_VERSION", "dev")

    def health(self):
        return health_status(SERVICE_NAME, self._version, self._ready)
