package observability

import (
	"context"
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability/testsupport"
)

func freePort(t *testing.T) int {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func TestRunServesUntilCancelled(t *testing.T) {
	port := freePort(t)
	opts := &Options{Name: "probe", Version: "test", Port: port, Logger: NewLogger("probe", "test")}
	opts.Processor = common.NewHealthServiceProcessor(probeHandler{opts})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- Run(ctx, *opts) }()

	url := "http://127.0.0.1:" + strconv.Itoa(port) + "/healthz"
	deadline := time.Now().Add(3 * time.Second)
	for {
		resp, err := http.Get(url)
		if err == nil {
			resp.Body.Close()
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("server never came up: %v", err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	if err := <-done; err != nil {
		t.Errorf("Run returned %v", err)
	}
}

func TestRunReportsListenError(t *testing.T) {
	l, err := net.Listen("tcp", ":0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	opts := Options{Name: "probe", Port: l.Addr().(*net.TCPAddr).Port, Processor: common.NewHealthServiceProcessor(nil)}
	if err := Run(context.Background(), opts); err == nil {
		t.Error("expected an error for a port already in use")
	}
}

func TestLoggerLevels(t *testing.T) {
	for _, level := range []string{"debug", "warn", "error", ""} {
		t.Setenv("LOG_LEVEL", level)
		if NewLogger("probe", "test") == nil {
			t.Fatalf("nil logger for level %q", level)
		}
	}
}

func TestDBHelpersFailFastOnUnreachableDatabase(t *testing.T) {
	ctx := context.Background()
	bad := "postgres://nobody:nothing@127.0.0.1:1/none?connect_timeout=1"
	if err := WaitForDB(ctx, bad, 0); err == nil {
		t.Error("WaitForDB should fail")
	}
	if _, err := OpenDB(ctx, bad); err == nil {
		t.Error("OpenDB should fail")
	}
	fsys := fstest.MapFS{"00001_x.sql": {Data: []byte("-- +goose Up\nSELECT 1;\n")}}
	if err := Migrate(ctx, bad, fsys); err == nil {
		t.Error("Migrate should fail")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if err := WaitForDB(cancelled, bad, time.Minute); !errors.Is(err, context.Canceled) {
		t.Errorf("WaitForDB on cancelled ctx = %v", err)
	}
}

func TestDBHelpersAgainstPostgres(t *testing.T) {
	url := testsupport.PostgresURL(t)
	ctx := context.Background()
	if err := WaitForDB(ctx, url, 10*time.Second); err != nil {
		t.Fatal(err)
	}
	pool, err := OpenDB(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	table := "platform_probe_" + strconv.Itoa(int(time.Now().UnixNano()%1_000_000))
	defer pool.Exec(ctx, "DROP TABLE IF EXISTS "+table+"; DROP TABLE IF EXISTS goose_db_version")
	fsys := fstest.MapFS{"00001_probe.sql": {Data: []byte(
		"-- +goose Up\nCREATE TABLE " + table + " (id int);\n-- +goose Down\nDROP TABLE " + table + ";\n")}}
	if err := Migrate(ctx, url, fsys); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+table).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(table, "platform_probe_") {
		t.Fatal("unexpected table name")
	}
}

func TestListenAddr(t *testing.T) {
	t.Setenv("HOST", "")
	if got := listenAddr(9101); got != ":9101" {
		t.Errorf("without HOST: %q, want %q", got, ":9101")
	}
	t.Setenv("HOST", "127.0.0.1")
	if got := listenAddr(9101); got != "127.0.0.1:9101" {
		t.Errorf("with HOST: %q, want %q", got, "127.0.0.1:9101")
	}
}

func TestRunListensOnHost(t *testing.T) {
	// 192.0.2.1 (TEST-NET-1) is never a local address, so Run can only fail if it listens on HOST.
	t.Setenv("HOST", "192.0.2.1")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	opts := Options{Name: "probe", Port: freePort(t), Processor: common.NewHealthServiceProcessor(nil)}
	if err := Run(ctx, opts); err == nil {
		t.Error("expected Run to fail: it should listen on HOST, which is not a local address")
	}
}
