import pytest

from partner_service import main as entry


@pytest.fixture
def uvicorn_options(monkeypatch):
    """Runs main() without a database or a server; returns what uvicorn.run was given."""
    options = {}
    monkeypatch.setattr(entry, "configure_logging", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "wait_for_database", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "migrate", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "build_app", lambda database_url: "app")
    monkeypatch.setattr(entry.uvicorn, "run", lambda app, **kwargs: options.update(kwargs))
    monkeypatch.setenv("DATABASE_URL", "postgresql://nobody@127.0.0.1:1/none")
    return options


def test_listens_on_host_when_set(monkeypatch, uvicorn_options):
    monkeypatch.setenv("HOST", "127.0.0.1")
    entry.main()
    assert uvicorn_options["host"] == "127.0.0.1"


def test_listens_on_every_interface_without_host(monkeypatch, uvicorn_options):
    monkeypatch.delenv("HOST", raising=False)
    entry.main()
    assert uvicorn_options["host"] == "0.0.0.0"  # noqa: S104 -- the expected default
