package observability

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/common"
)

type healthStub struct{}

func (healthStub) Health(context.Context) (*common.HealthStatus, error) {
	return &common.HealthStatus{Service: "stub", Version: "1", State: common.HealthState_OK, Checks: map[string]string{}}, nil
}

func TestThriftCallerCallsWithTheRequestAndCorrelationIDs(t *testing.T) {
	var got http.Header
	h := NewHandler(Options{Name: "stub", Version: "1", Processor: common.NewHealthServiceProcessor(healthStub{})})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/thrift" {
			got = r.Header.Clone()
		}
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)

	ctx := WithCorrelationID(WithRequestID(context.Background(), "req-1"), "corr-1")
	trans, err := NewThriftCaller(srv.URL+"/thrift", time.Second).Transport(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = trans.Close() }()
	status, err := common.NewHealthServiceClientFactory(trans, BinaryProtocol).Health(ctx)
	if err != nil || status.Service != "stub" {
		t.Fatalf("health = %+v err=%v", status, err)
	}
	if got.Get("X-Request-Id") != "req-1" || got.Get("X-Correlation-Id") != "corr-1" {
		t.Errorf("headers = %v", got)
	}
}

func TestThriftCallerFailsWhenUnreachable(t *testing.T) {
	trans, err := NewThriftCaller("http://127.0.0.1:1/thrift", time.Second).Transport(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := common.NewHealthServiceClientFactory(trans, BinaryProtocol).Health(context.Background()); err == nil {
		t.Fatal("expected an error from an unreachable service")
	}
}
