package audit

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"go.opentelemetry.io/otel/metric/noop"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

var errDown = errors.New("compliance-node unreachable")

// fakeOutbox keeps events in memory and applies Results like PostgresOutbox.
type fakeOutbox struct {
	mu        sync.Mutex
	pending   []Event
	failed    map[string]string
	countsErr error
}

func newFakeOutbox(n int) *fakeOutbox {
	o := &fakeOutbox{failed: map[string]string{}}
	for i := range n {
		o.pending = append(o.pending, Event{ID: fmt.Sprintf("e-%03d", i), Action: "milestone.complete"})
	}
	return o
}

func (o *fakeOutbox) Claim(_ context.Context, limit int, fn func([]Event) (Result, error)) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	n := min(limit, len(o.pending))
	if n == 0 {
		return 0, nil
	}
	result, err := fn(slices.Clone(o.pending[:n]))
	if err != nil {
		return 0, err
	}
	o.pending = slices.DeleteFunc(o.pending, func(e Event) bool {
		_, failed := result.Failed[e.ID]
		return slices.Contains(result.Sent, e.ID) || failed
	})
	maps.Copy(o.failed, result.Failed)
	return len(result.Sent), nil
}

func (o *fakeOutbox) Counts(context.Context) (int64, int64, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return int64(len(o.pending)), int64(len(o.failed)), o.countsErr
}

// fakeSender stores what it is sent. next scripts the first calls (nil: behave normally);
// events whose Action is in reject are refused as invalid.
type fakeSender struct {
	mu      sync.Mutex
	next    []error
	reject  map[string]string
	batches [][]Event
}

func (s *fakeSender) Send(_ context.Context, events []Event) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.next) > 0 {
		err := s.next[0]
		s.next = s.next[1:]
		if err != nil {
			return err
		}
	}
	for _, e := range events {
		if reason, ok := s.reject[e.Action]; ok {
			return &RejectedError{Reason: reason}
		}
	}
	s.batches = append(s.batches, slices.Clone(events))
	return nil
}

func newTestRelay(t *testing.T, o Outbox, s Sender, log *slog.Logger) *Relay {
	t.Helper()
	r, err := NewRelay(o, s, log, noop.NewMeterProvider().Meter("test"))
	if err != nil {
		t.Fatal(err)
	}
	r.jitter = func(d time.Duration) time.Duration { return d }
	return r
}

func sizes(batches [][]Event) []int {
	out := []int{}
	for _, b := range batches {
		out = append(out, len(b))
	}
	return out
}

func TestOnceSendsBatchesOfAtMostBatchSize(t *testing.T) {
	o, s := newFakeOutbox(250), &fakeSender{}
	r := newTestRelay(t, o, s, nil)
	for range 3 {
		if _, err := r.Once(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if got := sizes(s.batches); !slices.Equal(got, []int{100, 100, 50}) {
		t.Errorf("batch sizes = %v", got)
	}
	if len(o.pending) != 0 {
		t.Errorf("%d events left", len(o.pending))
	}
}

func TestOnceKeepsEventsWhenComplianceIsDown(t *testing.T) {
	o, s := newFakeOutbox(3), &fakeSender{next: []error{errDown}}
	r := newTestRelay(t, o, s, nil)
	if _, err := r.Once(context.Background()); !errors.Is(err, errDown) {
		t.Fatalf("err = %v", err)
	}
	if len(o.pending) != 3 {
		t.Fatalf("pending = %d, want 3", len(o.pending))
	}
	if sent, err := r.Once(context.Background()); err != nil || sent != 3 {
		t.Errorf("retry: sent=%d err=%v", sent, err)
	}
}

func TestOnceIsolatesRejectedEvents(t *testing.T) {
	o := newFakeOutbox(3)
	o.pending[1].Action = "Bad Action"
	s := &fakeSender{reject: map[string]string{"Bad Action": "events[0].action: Must look like resource.verb"}}
	var logs bytes.Buffer
	r := newTestRelay(t, o, s, slog.New(slog.NewJSONHandler(&logs, nil)))

	sent, err := r.Once(context.Background())
	if err != nil || sent != 2 {
		t.Fatalf("sent=%d err=%v", sent, err)
	}
	if got := sizes(s.batches); !slices.Equal(got, []int{1, 1}) {
		t.Errorf("batches = %v, want the two good events one by one", got)
	}
	if o.failed["e-001"] != "events[0].action: Must look like resource.verb" || len(o.pending) != 0 {
		t.Errorf("failed = %v, pending = %v", o.failed, o.pending)
	}
	if !strings.Contains(logs.String(), `"msg":"audit event rejected"`) || !strings.Contains(logs.String(), `"level":"ERROR"`) {
		t.Errorf("logs = %s", logs.String())
	}
}

func TestOnceGivesUpIsolatingWhenComplianceGoesAway(t *testing.T) {
	o := newFakeOutbox(2)
	o.pending[0].Action = "Bad Action"
	s := &fakeSender{next: []error{nil, nil, errDown}, reject: map[string]string{"Bad Action": "bad"}}
	r := newTestRelay(t, o, s, nil)
	if _, err := r.Once(context.Background()); !errors.Is(err, errDown) {
		t.Fatalf("err = %v", err)
	}
	if len(o.pending) != 2 || len(o.failed) != 0 {
		t.Errorf("pending = %d, failed = %v: nothing should change", len(o.pending), o.failed)
	}
}

func TestBackoffDoublesUpToTheMaximum(t *testing.T) {
	r := newTestRelay(t, newFakeOutbox(0), &fakeSender{}, nil)
	var got []time.Duration
	for failures := 1; failures <= 7; failures++ {
		got = append(got, r.backoff(failures))
	}
	want := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 30 * time.Second, 30 * time.Second}
	if !slices.Equal(got, want) {
		t.Errorf("backoff = %v", got)
	}
}

func TestEqualJitterStaysBetweenHalfAndAll(t *testing.T) {
	for range 1000 {
		if d := equalJitter(10 * time.Second); d < 5*time.Second || d > 10*time.Second {
			t.Fatalf("jitter = %v", d)
		}
	}
}

func TestRunBacksOffThenDrainsFullBatchesWithoutPausing(t *testing.T) {
	o, s := newFakeOutbox(150), &fakeSender{next: []error{errDown, errDown}}
	r := newTestRelay(t, o, s, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var waits []time.Duration
	r.sleep = func(_ context.Context, d time.Duration) bool {
		waits = append(waits, d)
		if len(waits) == 3 {
			cancel()
			return false
		}
		return true
	}
	r.Run(ctx)
	// Two failures (1 s, 2 s); then 100 sent and, at once, the other 50; then the normal 1 s pause.
	if want := []time.Duration{time.Second, 2 * time.Second, time.Second}; !slices.Equal(waits, want) {
		t.Errorf("waits = %v, want %v", waits, want)
	}
	if got := sizes(s.batches); !slices.Equal(got, []int{100, 50}) {
		t.Errorf("batches = %v", got)
	}
}

func TestRunStopsWhenTheContextEnds(t *testing.T) {
	r := newTestRelay(t, newFakeOutbox(0), &fakeSender{}, nil)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r.Run(ctx) // returns at once
	if sleepContext(ctx, time.Hour) {
		t.Error("sleepContext slept through a cancelled context")
	}
	if !sleepContext(context.Background(), time.Millisecond) {
		t.Error("sleepContext ended early")
	}
}

func TestRelayMetrics(t *testing.T) {
	reader := sdkmetric.NewManualReader()
	provider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	o := newFakeOutbox(3)
	o.failed["e-old"] = "bad"
	r, err := NewRelay(o, &fakeSender{next: []error{errDown}}, nil, provider.Meter("test"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.sleep = func(context.Context, time.Duration) bool { cancel(); return false }
	r.Run(ctx) // one failure, then stop

	var rm metricdata.ResourceMetrics
	if err := reader.Collect(context.Background(), &rm); err != nil {
		t.Fatal(err)
	}
	got := map[string]int64{}
	for _, scope := range rm.ScopeMetrics {
		for _, m := range scope.Metrics {
			switch data := m.Data.(type) {
			case metricdata.Gauge[int64]:
				got[m.Name] = data.DataPoints[0].Value
			case metricdata.Sum[int64]:
				got[m.Name] = data.DataPoints[0].Value
			}
		}
	}
	want := map[string]int64{"audit_outbox_pending": 3, "audit_outbox_failed": 1, "audit_relay_errors": 1}
	if !maps.Equal(got, want) {
		t.Errorf("metrics = %v, want %v", got, want)
	}

	o.countsErr = errors.New("database down")
	_ = reader.Collect(context.Background(), &rm) // the gauges skip a round; collection carries on
}
