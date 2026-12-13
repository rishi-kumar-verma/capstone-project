package observability

import (
	"net/http"
	"os"

	"github.com/DataDog/dd-trace-go/v2/ddtrace/ext"
	"github.com/DataDog/dd-trace-go/v2/ddtrace/tracer"
)

// TracingEnabled reports whether Datadog tracing is switched on (DD_TRACE_ENABLED=true).
func TracingEnabled() bool {
	return os.Getenv("DD_TRACE_ENABLED") == "true"
}

// StartTracing starts the Datadog tracer when enabled and returns its stop function.
func StartTracing(service, version string) (stop func()) {
	if !TracingEnabled() {
		return func() {}
	}
	if err := tracer.Start(tracer.WithService(service), tracer.WithServiceVersion(version)); err != nil {
		return func() {}
	}
	return tracer.Stop
}

// traceHTTP wraps a handler in a Datadog span, continuing any trace started by the caller.
func traceHTTP(service string, next http.Handler) http.Handler {
	if !TracingEnabled() {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		opts := []tracer.StartSpanOption{
			tracer.ServiceName(service),
			tracer.ResourceName(r.Method + " " + r.URL.Path),
			tracer.SpanType(ext.SpanTypeWeb),
		}
		if parent, err := tracer.Extract(tracer.HTTPHeadersCarrier(r.Header)); err == nil {
			opts = append(opts, tracer.ChildOf(parent))
		}
		span, ctx := tracer.StartSpanFromContext(r.Context(), "http.request", opts...)
		defer span.Finish()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
