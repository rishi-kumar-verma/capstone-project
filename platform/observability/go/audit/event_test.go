package audit

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel/trace"

	"brokerflow/contracts/gen/common"
)

func TestNewFillsTheCallerTheTimeAndTheIDs(t *testing.T) {
	traceID, _ := trace.TraceIDFromHex("0af7651916cd43dd8448eb211c80319c")
	spanID, _ := trace.SpanIDFromHex("b7ad6b7169203331")
	ctx := trace.ContextWithSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{TraceID: traceID, SpanID: spanID}))
	correlation := "corr-1"
	rc := &common.RequestContext{RequestId: "req-1", UserId: "u-coordinator", Role: "coordinator", CorrelationId: &correlation}
	now := time.Date(2027, 1, 5, 10, 0, 0, 0, time.FixedZone("EST", -5*3600))

	got := New(ctx, rc, now, Event{Source: "transaction-go", Action: "transaction.create", ResourceType: "transaction", ResourceID: "t-1",
		Details: map[string]string{"office": "Downtown"}})

	if _, err := uuid.Parse(got.ID); err != nil {
		t.Errorf("id %q is not a UUID", got.ID)
	}
	want := Event{
		ID: got.ID, OccurredAt: now.UTC(), Source: "transaction-go", ActorID: "u-coordinator", Role: "coordinator",
		Action: "transaction.create", ResourceType: "transaction", ResourceID: "t-1", Outcome: Success,
		Details: map[string]string{"office": "Downtown"}, RequestID: "req-1", CorrelationID: "corr-1",
		TraceID: "0af7651916cd43dd8448eb211c80319c",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("New() = %+v\nwant %+v", got, want)
	}
	if got.OccurredAt.Location() != time.UTC {
		t.Errorf("time not in UTC: %v", got.OccurredAt)
	}
}

func TestNewWithoutCallerOrSpan(t *testing.T) {
	got := New(context.Background(), nil, time.Now(), Event{Action: "transaction.create", Outcome: Failure})
	if got.ActorID != "unknown" || got.TraceID != "" || got.Outcome != Failure || got.RequestID != "" {
		t.Errorf("New() = %+v", got)
	}
}
