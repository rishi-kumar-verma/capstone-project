package audit

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/compliance"
	"brokerflow/platform/observability"
)

// fakeCompliance answers health and the two audit calls. Any other call reaches the nil embedded service and
// panics, so calls added to compliance.thrift need no change here.
type fakeCompliance struct {
	compliance.ComplianceService
	rc      *common.RequestContext
	got     []*compliance.AuditEvent
	invalid *common.ValidationError
}

var _ compliance.ComplianceService = (*fakeCompliance)(nil)

func (f *fakeCompliance) Health(context.Context) (*common.HealthStatus, error) {
	return &common.HealthStatus{Service: "compliance-node", Version: "test", State: common.HealthState_OK, Checks: map[string]string{}}, nil
}

func (f *fakeCompliance) RecordAuditEvents(_ context.Context, rc *common.RequestContext, events []*compliance.AuditEvent) error {
	f.rc, f.got = rc, events
	if f.invalid != nil {
		return f.invalid
	}
	return nil
}

func (f *fakeCompliance) ListAuditEvents(context.Context, *common.RequestContext, *compliance.AuditFilter, *common.PageRequest) (*compliance.AuditPage, error) {
	return &compliance.AuditPage{Items: []*compliance.AuditEvent{}, Page: &common.PageInfo{}}, nil
}

func serve(t *testing.T, fake *fakeCompliance) (string, *http.Header) {
	t.Helper()
	var header http.Header
	h := observability.NewHandler(observability.Options{Name: "compliance-node", Version: "test", Processor: compliance.NewComplianceServiceProcessor(fake)})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header = r.Header.Clone()
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	return srv.URL + "/thrift", &header
}

func TestThriftSenderSendsAsTheService(t *testing.T) {
	fake := &fakeCompliance{}
	url, header := serve(t, fake)
	sender := ThriftSender{Caller: observability.NewThriftCaller(url, time.Second), Source: "transaction-go"}
	e := Event{ID: "00000000-0000-4000-8000-000000000001", OccurredAt: time.Date(2027, 1, 5, 10, 0, 0, 123456000, time.UTC),
		Source: "transaction-go", ActorID: "u-coordinator", Action: "transaction.create", ResourceType: "transaction",
		ResourceID: "t-1", Outcome: Denied, Details: map[string]string{"office": "Downtown"}, RequestID: "req-1"}

	if err := sender.Send(observability.WithRequestID(context.Background(), "relay-1"), []Event{e}); err != nil {
		t.Fatal(err)
	}
	if fake.rc.UserId != "transaction-go" || fake.rc.Role != "service" || fake.rc.RequestId == "" {
		t.Errorf("rc = %+v", fake.rc)
	}
	got := fake.got[0]
	if got.EventId != e.ID || got.OccurredAt != "2027-01-05T10:00:00.123456Z" || got.Outcome != compliance.AuditOutcome_DENIED ||
		got.GetResourceId() != "t-1" || got.Role != nil || got.GetRequestId() != "req-1" || got.TraceId != nil || got.Details["office"] != "Downtown" {
		t.Errorf("sent %+v", got)
	}
	if header.Get("X-Request-Id") != "relay-1" {
		t.Errorf("X-Request-Id = %q", header.Get("X-Request-Id"))
	}
}

func TestThriftSenderTurnsValidationErrorsIntoRejections(t *testing.T) {
	fake := &fakeCompliance{invalid: &common.ValidationError{Message: "Audit request is invalid",
		Fields: []*common.FieldError{{Field: "events[0].action", Message: "Must look like resource.verb"}}}}
	url, _ := serve(t, fake)
	err := ThriftSender{Caller: observability.NewThriftCaller(url, time.Second), Source: "transaction-go"}.Send(context.Background(), []Event{{ID: "x"}})
	var rejected *RejectedError
	if !errors.As(err, &rejected) || rejected.Reason != "Audit request is invalid; events[0].action: Must look like resource.verb" {
		t.Errorf("err = %v", err)
	}
}

func TestThriftSenderReportsAnUnreachableService(t *testing.T) {
	err := ThriftSender{Caller: observability.NewThriftCaller("http://127.0.0.1:1/thrift", time.Second)}.Send(context.Background(), []Event{{ID: "x"}})
	var rejected *RejectedError
	if err == nil || errors.As(err, &rejected) {
		t.Errorf("err = %v, want a plain error", err)
	}
}
