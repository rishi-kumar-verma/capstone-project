package observability

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"

	"brokerflow/contracts/gen/common"
)

func TestTelemetryIsANoOpWithoutAnEndpoint(t *testing.T) {
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "")
	if TelemetryEnabled() {
		t.Fatal("telemetry should be off without OTEL_EXPORTER_OTLP_ENDPOINT")
	}
	before := otel.GetTracerProvider()
	stop := StartTelemetry(context.Background(), "probe", "test")
	stop()
	if otel.GetTracerProvider() != before {
		t.Error("the global tracer provider changed although telemetry is off")
	}
}

func TestTelemetryStartsAndStopsWithAnEndpoint(t *testing.T) {
	// Nothing listens here; exporting fails quietly in the background and shutdown still returns.
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://127.0.0.1:1")
	t.Setenv("OTEL_SERVICE_NAME", "probe-override")
	t.Setenv("APP_ENV", "test")
	before := otel.GetTracerProvider()
	t.Cleanup(func() { otel.SetTracerProvider(before) })
	stop := StartTelemetry(context.Background(), "probe", "1.2.3")
	if _, ok := otel.GetTracerProvider().(*sdktrace.TracerProvider); !ok {
		t.Errorf("tracer provider = %T, want the SDK provider", otel.GetTracerProvider())
	}
	res := telemetryResource("probe", "1.2.3")
	want := map[attribute.Key]string{"service.name": "probe-override", "service.version": "1.2.3", "deployment.environment": "test"}
	for key, value := range want {
		if got, _ := res.Set().Value(key); got.AsString() != value {
			t.Errorf("resource %s = %q, want %q", key, got.AsString(), value)
		}
	}
	stop()
}

// A Thrift request through NewHandler makes a server span, and a log line written while handling it
// carries that span's trace id, plus the request's correlation id.
func TestServerSpanAndTraceIDsInLogs(t *testing.T) {
	recorder := tracetest.NewSpanRecorder()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	before := otel.GetTracerProvider()
	otel.SetTracerProvider(provider)
	t.Cleanup(func() { otel.SetTracerProvider(before) })

	var logs bytes.Buffer
	logger := newLogger(&logs, "probe", "test")
	opts := &Options{Name: "probe", Version: "test", Logger: logger, Ready: func(ctx context.Context) error {
		logger.InfoContext(ctx, "checking dependencies")
		return nil
	}}
	opts.Processor = common.NewHealthServiceProcessor(probeHandler{opts})
	srv := httptest.NewServer(NewHandler(*opts))
	t.Cleanup(srv.Close)

	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	trans.(*thrift.THttpClient).SetHeader("X-Correlation-Id", "corr-42")
	client := common.NewHealthServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
	if _, err := client.Health(context.Background()); err != nil {
		t.Fatal(err)
	}

	var server sdktrace.ReadOnlySpan
	for _, s := range recorder.Ended() {
		if s.SpanKind() == trace.SpanKindServer {
			server = s
		}
	}
	if server == nil {
		t.Fatalf("no server span among %d spans", len(recorder.Ended()))
	}
	if !hasAttribute(server, "brokerflow.correlation_id", "corr-42") {
		t.Errorf("server span attributes = %v", server.Attributes())
	}

	line := findLog(t, logs.String(), "checking dependencies")
	if line["trace_id"] != server.SpanContext().TraceID().String() {
		t.Errorf("log trace_id = %v, want %s", line["trace_id"], server.SpanContext().TraceID())
	}
	if line["span_id"] == nil || line["correlation_id"] != "corr-42" || line["request_id"] == nil {
		t.Errorf("log line = %v", line)
	}
}

func TestProbesAreNotTraced(t *testing.T) {
	recorder := tracetest.NewSpanRecorder()
	before := otel.GetTracerProvider()
	otel.SetTracerProvider(sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder)))
	t.Cleanup(func() { otel.SetTracerProvider(before) })
	srv := newServer(t, nil)
	for _, path := range []string{"/healthz", "/readyz"} {
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
	}
	if n := len(recorder.Ended()); n != 0 {
		t.Errorf("probes produced %d spans", n)
	}
}

func TestLogsWithoutASpanHaveNoTraceFields(t *testing.T) {
	var logs bytes.Buffer
	newLogger(&logs, "probe", "test").InfoContext(context.Background(), "plain")
	line := findLog(t, logs.String(), "plain")
	if _, ok := line["trace_id"]; ok {
		t.Errorf("unexpected trace_id in %v", line)
	}
	if line["service"] != "probe" || line["env"] == nil {
		t.Errorf("static fields missing: %v", line)
	}
}

func hasAttribute(s sdktrace.ReadOnlySpan, key, value string) bool {
	for _, kv := range s.Attributes() {
		if string(kv.Key) == key && kv.Value.AsString() == value {
			return true
		}
	}
	return false
}

func findLog(t *testing.T, output, msg string) map[string]any {
	t.Helper()
	for _, raw := range strings.Split(strings.TrimSpace(output), "\n") {
		var line map[string]any
		if json.Unmarshal([]byte(raw), &line) == nil && line["msg"] == msg {
			return line
		}
	}
	t.Fatalf("no log line %q in:\n%s", msg, output)
	return nil
}
