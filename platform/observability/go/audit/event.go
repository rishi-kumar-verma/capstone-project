// Package audit records what users and services do (ADR-009). A service writes each event to its own
// audit_outbox table in the same database transaction as the change it describes (Record); a Relay hands
// the events to compliance-node, which keeps the append-only trail.
package audit

import (
	"context"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel/trace"

	"brokerflow/contracts/gen/common"
)

type Outcome string

const (
	Success Outcome = "success"
	Denied  Outcome = "denied"
	Failure Outcome = "failure"
)

// Event is one audit event. Action is "<resource>.<verb>", e.g. "milestone.complete". Events about a
// transaction use ResourceType "transaction" and the transaction's id, so its Activity lists them all.
type Event struct {
	ID            string
	OccurredAt    time.Time
	Source        string
	ActorID       string
	Role          string
	Action        string
	ResourceType  string
	ResourceID    string
	Outcome       Outcome
	Details       map[string]string
	RequestID     string
	CorrelationID string
	TraceID       string
}

// New completes e for a change made at now on behalf of the caller in rc: a fresh id, the time in UTC,
// the actor and role, the request and correlation ids, and the trace id of the span in ctx.
// e names the change (Source, Action, ResourceType, ResourceID, Details); Outcome defaults to Success.
func New(ctx context.Context, rc *common.RequestContext, now time.Time, e Event) Event {
	e.ID = uuid.NewString()
	e.OccurredAt = now.UTC()
	if e.Outcome == "" {
		e.Outcome = Success
	}
	if rc != nil {
		e.ActorID = rc.UserId
		e.Role = rc.Role
		e.RequestID = rc.RequestId
		e.CorrelationID = rc.GetCorrelationId()
	}
	if e.ActorID == "" {
		e.ActorID = "unknown"
	}
	if sc := trace.SpanContextFromContext(ctx); sc.HasTraceID() {
		e.TraceID = sc.TraceID().String()
	}
	return e
}
