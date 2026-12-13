import importlib
import os


def tracing_enabled() -> bool:
    return os.environ.get("DD_TRACE_ENABLED") == "true"


def start_tracing() -> bool:
    """Enable Datadog auto-instrumentation when DD_TRACE_ENABLED=true and ddtrace is installed.

    Call before importing the web framework. Returns True when tracing was started.
    """
    if not tracing_enabled():
        return False
    try:
        importlib.import_module("ddtrace.auto")
    except ImportError:
        return False
    return True
