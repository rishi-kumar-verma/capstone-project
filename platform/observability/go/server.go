package observability

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/apache/thrift/lib/go/thrift"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/trace"

	"brokerflow/contracts/gen/common"
)

// Options configures a BrokerFlow Thrift-over-HTTP service.
type Options struct {
	Name      string
	Version   string
	Port      int
	Processor thrift.TProcessor
	// Ready reports whether dependencies (e.g. the database) are reachable.
	Ready  func(ctx context.Context) error
	Logger *slog.Logger
}

// NewHandler builds the HTTP surface every service exposes:
// POST /thrift (binary protocol), GET /healthz (process up), GET /readyz (dependencies up).
func NewHandler(opts Options) http.Handler {
	logger := opts.Logger
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	pf := thrift.NewTBinaryProtocolFactoryConf(&thrift.TConfiguration{})
	mux := http.NewServeMux()
	mux.HandleFunc("POST /thrift", thrift.NewThriftHandlerFunc(opts.Processor, pf, pf))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := ready(opts, ctx); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "unavailable", "error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})
	// Server spans and HTTP metrics come from otelhttp (a no-op until StartTelemetry installs providers).
	// Probes are left out: they would drown the traces.
	return otelhttp.NewHandler(withRequestID(logger, mux), opts.Name,
		otelhttp.WithFilter(func(r *http.Request) bool { return r.URL.Path != "/healthz" && r.URL.Path != "/readyz" }),
		otelhttp.WithSpanNameFormatter(func(_ string, r *http.Request) string { return r.Method + " " + r.URL.Path }),
	)
}

// Health builds the HealthStatus returned by every service's Thrift health() call.
func Health(ctx context.Context, opts Options) *common.HealthStatus {
	status := &common.HealthStatus{
		Service: opts.Name,
		Version: opts.Version,
		State:   common.HealthState_OK,
		Checks:  map[string]string{},
	}
	if err := ready(opts, ctx); err != nil {
		status.State = common.HealthState_DOWN
		status.Checks["dependencies"] = err.Error()
	} else if opts.Ready != nil {
		status.Checks["dependencies"] = "ok"
	}
	return status
}

// listenAddr is where Run listens: HOST and the port, or every interface when HOST is unset or empty.
func listenAddr(port int) string {
	return net.JoinHostPort(EnvString("HOST", ""), strconv.Itoa(port))
}

// Run serves until ctx is cancelled, then shuts down gracefully.
func Run(ctx context.Context, opts Options) error {
	srv := &http.Server{
		Addr:              listenAddr(opts.Port),
		Handler:           NewHandler(opts),
		ReadHeaderTimeout: 5 * time.Second,
	}
	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	if opts.Logger != nil {
		opts.Logger.Info("listening", slog.Int("port", opts.Port))
	}
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			return err
		}
		if err := <-errCh; !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	}
}

// RunHealthcheckIfRequested implements `<binary> healthcheck` for distroless container HEALTHCHECKs:
// it probes /healthz on the local port and exits.
func RunHealthcheckIfRequested(port int) {
	if len(os.Args) < 2 || os.Args[1] != "healthcheck" {
		return
	}
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/healthz", port))
	if err != nil || resp.StatusCode != http.StatusOK {
		os.Exit(1)
	}
	os.Exit(0)
}

func ready(opts Options, ctx context.Context) error {
	if opts.Ready == nil {
		return nil
	}
	return opts.Ready(ctx)
}

func withRequestID(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-Id")
		if id == "" {
			id = newID()
		}
		w.Header().Set("X-Request-Id", id)
		ctx := WithRequestID(r.Context(), id)
		if correlation := r.Header.Get("X-Correlation-Id"); correlation != "" {
			ctx = WithCorrelationID(ctx, correlation)
			trace.SpanFromContext(ctx).SetAttributes(attribute.String("brokerflow.correlation_id", correlation))
		}
		start := time.Now()
		next.ServeHTTP(w, r.WithContext(ctx))
		if r.URL.Path != "/healthz" {
			logger.InfoContext(ctx, "request",
				slog.String("method", r.Method),
				slog.String("path", r.URL.Path),
				slog.Duration("duration", time.Since(start)),
			)
		}
	})
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
