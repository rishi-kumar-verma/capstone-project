package observability

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
)

type probeHandler struct{ opts *Options }

func (h probeHandler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return Health(ctx, *h.opts), nil
}

func newServer(t *testing.T, ready func(context.Context) error) *httptest.Server {
	t.Helper()
	opts := &Options{Name: "probe", Version: "test", Ready: ready}
	opts.Processor = common.NewHealthServiceProcessor(probeHandler{opts})
	srv := httptest.NewServer(NewHandler(*opts))
	t.Cleanup(srv.Close)
	return srv
}

func healthClient(t *testing.T, url string) *common.HealthServiceClient {
	t.Helper()
	trans, err := thrift.NewTHttpClient(url + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	pf := thrift.NewTBinaryProtocolFactoryConf(nil)
	return common.NewHealthServiceClientFactory(trans, pf)
}

func TestThriftRoundTrip(t *testing.T) {
	srv := newServer(t, nil)
	got, err := healthClient(t, srv.URL).Health(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got.Service != "probe" || got.State != common.HealthState_OK {
		t.Errorf("health = %+v", got)
	}
}

func TestHealthReportsDownWhenNotReady(t *testing.T) {
	srv := newServer(t, func(context.Context) error { return errors.New("db unreachable") })
	got, err := healthClient(t, srv.URL).Health(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got.State != common.HealthState_DOWN || got.Checks["dependencies"] != "db unreachable" {
		t.Errorf("health = %+v", got)
	}
}

func TestHTTPProbes(t *testing.T) {
	cases := []struct {
		name  string
		ready func(context.Context) error
		path  string
		want  int
	}{
		{"healthz always ok", func(context.Context) error { return errors.New("down") }, "/healthz", 200},
		{"readyz ok", nil, "/readyz", 200},
		{"readyz unavailable", func(context.Context) error { return errors.New("down") }, "/readyz", 503},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := newServer(t, tc.ready)
			resp, err := http.Get(srv.URL + tc.path)
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			if resp.StatusCode != tc.want {
				t.Errorf("status = %d, want %d", resp.StatusCode, tc.want)
			}
		})
	}
}

func TestRequestIDEchoedOrGenerated(t *testing.T) {
	srv := newServer(t, nil)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/healthz", nil)
	req.Header.Set("X-Request-Id", "abc123")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if got := resp.Header.Get("X-Request-Id"); got != "abc123" {
		t.Errorf("echoed id = %q", got)
	}
	resp, err = http.Get(srv.URL + "/healthz")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if len(resp.Header.Get("X-Request-Id")) != 16 {
		t.Errorf("generated id = %q", resp.Header.Get("X-Request-Id"))
	}
}

func TestEnvHelpers(t *testing.T) {
	t.Setenv("BF_TEST_STR", "x")
	t.Setenv("BF_TEST_INT", "42")
	t.Setenv("BF_TEST_BAD", "nope")
	if EnvString("BF_TEST_STR", "d") != "x" || EnvString("BF_TEST_MISSING", "d") != "d" {
		t.Error("EnvString")
	}
	if EnvInt("BF_TEST_INT", 1) != 42 || EnvInt("BF_TEST_BAD", 1) != 1 || EnvInt("BF_TEST_MISSING", 7) != 7 {
		t.Error("EnvInt")
	}
}

func TestRequestIDContext(t *testing.T) {
	ctx := WithRequestID(context.Background(), "r1")
	if RequestID(ctx) != "r1" || RequestID(context.Background()) != "" {
		t.Error("request id context helpers")
	}
}
