"""Container health check: ``python -m brokerflow_observability.healthcheck``.

Exits 0 when this container's own ``GET /healthz`` on ``$PORT`` answers 2xx, else 1. A module rather
than ``python -c "<code>"``: Podman 4's Docker-compatible API (CI's runner) splits health-check
arguments on spaces, which broke the inline check.
"""

import os
import sys
import urllib.error
import urllib.request


def probe(port: str | None, timeout: float = 2.0) -> int:
    if not port:
        return 1
    url = f"http://127.0.0.1:{port}/healthz"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as res:  # noqa: S310 -- fixed loopback http URL
            return 0 if 200 <= res.status < 300 else 1
    except (urllib.error.URLError, OSError):
        return 1


def main() -> None:
    sys.exit(probe(os.environ.get("PORT")))


if __name__ == "__main__":  # pragma: no cover
    main()
