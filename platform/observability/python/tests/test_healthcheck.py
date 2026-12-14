import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from brokerflow_observability import healthcheck


def _server(status: int) -> HTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(status if self.path == "/healthz" else 404)
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    return HTTPServer(("127.0.0.1", 0), Handler)


@pytest.fixture
def serve() -> Iterator[object]:
    servers: list[HTTPServer] = []

    def start(status: int) -> str:
        server = _server(status)
        servers.append(server)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return str(server.server_address[1])

    yield start
    for server in servers:
        server.shutdown()
        server.server_close()


def test_passes_when_healthz_answers_200(serve) -> None:
    assert healthcheck.probe(serve(200)) == 0


def test_fails_when_healthz_answers_an_error(serve) -> None:
    assert healthcheck.probe(serve(503)) == 1


def test_fails_when_nothing_listens() -> None:
    server = _server(200)
    port = str(server.server_address[1])
    server.server_close()
    assert healthcheck.probe(port) == 1


def test_fails_without_a_port() -> None:
    assert healthcheck.probe(None) == 1
    assert healthcheck.probe("") == 1


def test_main_exits_with_the_probe_result(serve, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PORT", serve(200))
    with pytest.raises(SystemExit) as exit_info:
        healthcheck.main()
    assert exit_info.value.code == 0
