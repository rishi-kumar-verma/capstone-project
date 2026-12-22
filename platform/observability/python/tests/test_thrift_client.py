import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from opentelemetry.sdk.trace import TracerProvider
from thrift.protocol import TBinaryProtocol
from thrift.Thrift import TApplicationException
from thrift.transport import TTransport

from brokerflow_contracts.common.ttypes import (
    HealthState,
    HealthStatus,
    NotFound,
    Unavailable,
)
from brokerflow_contracts.compliance import ComplianceService
from brokerflow_observability.log import correlation_id_var, request_id_var
from brokerflow_observability.thrift_client import ThriftCaller, dependency_error


class Handler:
    def health(self):
        return HealthStatus(service="probe", version="1", state=HealthState.OK, checks={})

    def getComplianceFile(self, rc, transaction_id):
        raise NotFound(message=f"no file for {transaction_id}")


@pytest.fixture
def server():
    """A real HTTP server running a generated processor; `seen` holds the headers of each call."""
    seen: list[dict[str, str]] = []
    behaviour = {"status": 200, "delay": 0.0}
    release = threading.Event()
    processor = ComplianceService.Processor(Handler())

    class Endpoint(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            seen.append({k.lower(): v for k, v in self.headers.items()})
            if behaviour["delay"]:
                release.wait(behaviour["delay"])
            if behaviour["status"] != 200:
                self.send_response(behaviour["status"])
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            out = TTransport.TMemoryBuffer()
            processor.process(
                TBinaryProtocol.TBinaryProtocol(TTransport.TMemoryBuffer(body)),
                TBinaryProtocol.TBinaryProtocol(out),
            )
            self.send_response(200)
            self.send_header("Content-Length", str(len(out.getvalue())))
            self.end_headers()
            self.wfile.write(out.getvalue())

        def log_message(self, *args):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Endpoint)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    url = f"http://127.0.0.1:{httpd.server_port}/thrift"
    yield url, seen, behaviour
    release.set()
    httpd.shutdown()
    httpd.server_close()
    thread.join()


def test_a_call_round_trips(server):
    url, _, _ = server
    caller = ThriftCaller(url, ComplianceService.Client, 2.0)
    assert caller.call("health").service == "probe"


def test_ids_and_trace_context_travel_as_headers(server):
    url, seen, _ = server
    caller = ThriftCaller(url, ComplianceService.Client, 2.0)
    request_token = request_id_var.set("req-1")
    correlation_token = correlation_id_var.set("corr-1")
    try:
        with TracerProvider().get_tracer("test").start_as_current_span("outer") as outer:
            caller.call("health")
    finally:
        request_id_var.reset(request_token)
        correlation_id_var.reset(correlation_token)
    headers = seen[0]
    assert headers["x-request-id"] == "req-1"
    assert headers["x-correlation-id"] == "corr-1"
    trace_id = format(outer.get_span_context().trace_id, "032x")
    assert headers["traceparent"].split("-")[1] == trace_id


def test_unset_ids_are_not_sent(server):
    url, seen, _ = server
    ThriftCaller(url, ComplianceService.Client, 2.0).call("health")
    assert "x-request-id" not in seen[0]
    assert "x-correlation-id" not in seen[0]


def test_a_declared_exception_stays(server):
    url, _, _ = server
    caller = ThriftCaller(url, ComplianceService.Client, 2.0)
    with pytest.raises(NotFound) as raised:
        caller.call("getComplianceFile", None, "t-1")
    assert dependency_error("compliance-node", raised.value) is raised.value


def test_a_closed_port_becomes_unavailable(server):
    url, _, _ = server
    closed = ThriftCaller("http://127.0.0.1:1/thrift", ComplianceService.Client, 2.0)
    with pytest.raises(Exception) as raised:
        closed.call("health")
    assert_unavailable(dependency_error("compliance-node", raised.value))


def test_a_slow_answer_becomes_unavailable(server):
    url, _, behaviour = server
    behaviour["delay"] = 5.0
    caller = ThriftCaller(url, ComplianceService.Client, 0.2)
    with pytest.raises(Exception) as raised:
        caller.call("health")
    assert_unavailable(dependency_error("compliance-node", raised.value))


def test_an_http_error_becomes_unavailable(server):
    url, _, behaviour = server
    behaviour["status"] = 500
    caller = ThriftCaller(url, ComplianceService.Client, 2.0)
    with pytest.raises(Exception) as raised:
        caller.call("health")
    assert_unavailable(dependency_error("compliance-node", raised.value))


def test_an_application_exception_becomes_unavailable():
    error = TApplicationException(TApplicationException.INTERNAL_ERROR, "boom")
    assert_unavailable(dependency_error("compliance-node", error))


def test_a_bad_argument_surfaces_its_own_error(server):
    url, _, _ = server
    caller = ThriftCaller(url, ComplianceService.Client, 2.0)
    with pytest.raises(TypeError):
        caller.call("health", "one argument too many")


def assert_unavailable(error):
    assert isinstance(error, Unavailable)
    assert error.dependency == "compliance-node"
    assert error.message == "compliance-node did not answer"
