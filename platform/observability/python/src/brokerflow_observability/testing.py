"""Test helper: call a Thrift method through a Starlette TestClient (no real socket needed)."""

from thrift.protocol import TBinaryProtocol
from thrift.transport import TTransport


def thrift_call(test_client, client_cls, method: str, *args):
    """Serialize `method(*args)` with a generated client, POST it to /thrift, decode the reply."""
    out_buffer = TTransport.TMemoryBuffer()
    client = client_cls(None, TBinaryProtocol.TBinaryProtocol(out_buffer))
    getattr(client, f"send_{method}")(*args)
    response = test_client.post(
        "/thrift",
        content=out_buffer.getvalue(),
        headers={"content-type": "application/x-thrift"},
    )
    response.raise_for_status()
    client._iprot = TBinaryProtocol.TBinaryProtocol(TTransport.TMemoryBuffer(response.content))
    return getattr(client, f"recv_{method}")()
