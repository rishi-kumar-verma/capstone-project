"""OpenTelemetry for Python services: traces and metrics over OTLP/HTTP.

Telemetry is on only when OTEL_EXPORTER_OTLP_ENDPOINT is set. Call start_telemetry(app, ...) once
the FastAPI app is built.
"""

import os
from collections.abc import Callable
from dataclasses import dataclass, field

from fastapi import FastAPI
from opentelemetry import metrics, trace
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SimpleSpanProcessor, SpanExporter

METRIC_INTERVAL_MS = 15_000
# Probes would drown the traces.
UNTRACED_URLS = "healthz,readyz"


@dataclass
class Telemetry:
    tracer_provider: TracerProvider
    _stops: list[Callable[[], object]] = field(default_factory=list)

    def shutdown(self) -> None:
        """Flushes and stops exporting; undoes global instrumentation."""
        for stop in reversed(self._stops):
            stop()
        self.tracer_provider.shutdown()


def telemetry_enabled() -> bool:
    return bool(os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT"))


def _resource(service_name: str, version: str) -> Resource:
    return Resource.create(
        {
            "service.name": os.environ.get("OTEL_SERVICE_NAME") or service_name,
            "service.version": version,
            "deployment.environment": os.environ.get("APP_ENV", "development"),
        }
    )


def start_telemetry(
    app: FastAPI, service_name: str, version: str, *, span_exporter: SpanExporter | None = None
) -> Telemetry | None:
    """Instruments the app (FastAPI server spans), psycopg and system metrics, over OTLP.

    span_exporter is a test hook: spans go there synchronously and nothing global is installed.
    Returns None when telemetry is off.
    """
    if span_exporter is None and not telemetry_enabled():
        return None
    resource = _resource(service_name, version)
    telemetry = Telemetry(TracerProvider(resource=resource))
    provider = telemetry.tracer_provider
    if span_exporter is not None:
        provider.add_span_processor(SimpleSpanProcessor(span_exporter))
    else:
        # The exporters read OTEL_EXPORTER_OTLP_ENDPOINT and the other OTEL_EXPORTER_OTLP_*
        # settings themselves.
        from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor
        from opentelemetry.instrumentation.system_metrics import SystemMetricsInstrumentor
        from opentelemetry.sdk.metrics import MeterProvider
        from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader

        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
        reader = PeriodicExportingMetricReader(
            OTLPMetricExporter(), export_interval_millis=METRIC_INTERVAL_MS
        )
        meter_provider = MeterProvider(resource=resource, metric_readers=[reader])
        trace.set_tracer_provider(provider)
        metrics.set_meter_provider(meter_provider)
        psycopg, system = PsycopgInstrumentor(), SystemMetricsInstrumentor()
        psycopg.instrument(tracer_provider=provider)
        system.instrument(meter_provider=meter_provider)
        telemetry._stops += [meter_provider.shutdown, psycopg.uninstrument, system.uninstrument]
    FastAPIInstrumentor.instrument_app(app, tracer_provider=provider, excluded_urls=UNTRACED_URLS)
    return telemetry
