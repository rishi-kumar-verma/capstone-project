package audit

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/compliance"
	"brokerflow/platform/observability"
)

// ThriftSender sends events to compliance-node's recordAuditEvents.
type ThriftSender struct {
	Caller *observability.ThriftCaller
	Source string // the calling service, sent as the RequestContext user
}

func (s ThriftSender) Send(ctx context.Context, events []Event) error {
	trans, err := s.Caller.Transport(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = trans.Close() }()
	rc := &common.RequestContext{RequestId: uuid.NewString(), UserId: s.Source, Role: "service"}
	err = compliance.NewComplianceServiceClientFactory(trans, observability.BinaryProtocol).RecordAuditEvents(ctx, rc, toThrift(events))
	var invalid *common.ValidationError
	if errors.As(err, &invalid) {
		return &RejectedError{Reason: describe(invalid)}
	}
	return err
}

var thriftOutcomes = map[Outcome]compliance.AuditOutcome{
	Success: compliance.AuditOutcome_SUCCESS,
	Denied:  compliance.AuditOutcome_DENIED,
	Failure: compliance.AuditOutcome_FAILURE,
}

func toThrift(events []Event) []*compliance.AuditEvent {
	out := make([]*compliance.AuditEvent, len(events))
	for i, e := range events {
		out[i] = &compliance.AuditEvent{
			EventId: e.ID, OccurredAt: e.OccurredAt.UTC().Format(time.RFC3339Nano), Source: e.Source, ActorId: e.ActorID,
			Role: optional(e.Role), Action: e.Action, ResourceType: e.ResourceType, ResourceId: optional(e.ResourceID),
			Outcome: thriftOutcomes[e.Outcome], Details: e.Details, RequestId: optional(e.RequestID),
			CorrelationId: optional(e.CorrelationID), TraceId: optional(e.TraceID),
		}
	}
	return out
}

func describe(invalid *common.ValidationError) string {
	parts := []string{invalid.Message}
	for _, f := range invalid.Fields {
		parts = append(parts, f.Field+": "+f.Message)
	}
	return strings.Join(parts, "; ")
}

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
