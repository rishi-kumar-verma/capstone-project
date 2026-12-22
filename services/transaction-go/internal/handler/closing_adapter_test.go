package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/compliance"
	"brokerflow/contracts/gen/partner"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

// The stubs embed the service interface (nil) and answer only what closing asks.
type stubCompliance struct {
	compliance.ComplianceService
	files map[string]*compliance.ComplianceFile
}

func (s stubCompliance) GetComplianceFile(_ context.Context, _ *common.RequestContext, transactionID string) (*compliance.ComplianceFile, error) {
	if f, ok := s.files[transactionID]; ok {
		return f, nil
	}
	return nil, &common.NotFound{Message: "transaction not found"}
}

type stubPartner struct {
	partner.PartnerService
	tasks map[string][]*partner.PartnerTask
}

func (s stubPartner) ListTasks(_ context.Context, _ *common.RequestContext, transactionID string) ([]*partner.PartnerTask, error) {
	return s.tasks[transactionID], nil
}

type stubSale struct {
	property.PropertyService
	sold []string
}

func (s *stubSale) MarkSold(_ context.Context, _ *common.RequestContext, id string) (*property.Listing, error) {
	if id != offerID {
		return nil, &common.NotFound{Message: "offer not found"}
	}
	s.sold = append(s.sold, id)
	return acceptedOffer(offerID).Listing, nil
}

func serve(t *testing.T, name string, processor thrift.TProcessor) *observability.ThriftCaller {
	t.Helper()
	srv := httptest.NewServer(observability.NewHandler(observability.Options{Name: name, Version: "test", Processor: processor}))
	t.Cleanup(srv.Close)
	return observability.NewThriftCaller(srv.URL+"/thrift", 2*time.Second)
}

func task(title, company string, status partner.TaskStatus) *partner.PartnerTask {
	return &partner.PartnerTask{ID: title, Title: title, Company: company, Status: status}
}

func TestThriftClosing(t *testing.T) {
	const tx = "tx-1"
	approved, ready := compliance.FileState_APPROVED, compliance.FileState_READY_TO_APPROVE
	files := map[string]*compliance.ComplianceFile{
		"approved": {TransactionId: "approved", State: &approved},
		"ready":    {TransactionId: "ready", State: &ready},
		"new":      {TransactionId: "new"},
	}
	tasks := map[string][]*partner.PartnerTask{
		tx: {
			task("Earnest money receipt", "Lone Star Escrow", partner.TaskStatus_DONE),
			task("Title search and commitment", "Lone Star Title", partner.TaskStatus_IN_PROGRESS),
			task("Loan approval", "First Bank", partner.TaskStatus_BLOCKED),
		},
	}
	sale := &stubSale{}
	closing := ThriftClosing{
		Compliance: serve(t, "compliance-node", compliance.NewComplianceServiceProcessor(stubCompliance{files: files})),
		Partner:    serve(t, "partner-python", partner.NewPartnerServiceProcessor(stubPartner{tasks: tasks})),
		Property:   serve(t, "property-go", property.NewPropertyServiceProcessor(sale)),
	}
	ctx := context.Background()

	for id, want := range map[string]bool{"approved": true, "ready": false, "new": false, "never-seen": false} {
		if got, err := closing.DocumentsApproved(ctx, rc("d"), id); err != nil || got != want {
			t.Errorf("DocumentsApproved(%s) = %v, %v; want %v", id, got, err, want)
		}
	}

	open, total, err := closing.Tasks(ctx, rc("t"), tx)
	if err != nil || total != 3 || !slices.Equal(open, []string{"Title search and commitment (Lone Star Title)", "Loan approval (First Bank)"}) {
		t.Errorf("Tasks = %v, %d, %v", open, total, err)
	}
	if open, total, err := closing.Tasks(ctx, rc("t2"), "no-tasks"); err != nil || total != 0 || open == nil || len(open) != 0 {
		t.Errorf("no tasks: %#v, %d, %v", open, total, err)
	}

	if err := closing.MarkSold(ctx, rc("s"), offerID); err != nil || !slices.Equal(sale.sold, []string{offerID}) {
		t.Errorf("MarkSold = %v, sold %v", err, sale.sold)
	}
	var notFound *common.NotFound
	if err := closing.MarkSold(ctx, rc("s2"), "other"); !errors.As(err, &notFound) {
		t.Errorf("unknown offer: %T %v, want NotFound passed on", err, err)
	}
}

func TestThriftClosingWhenAServiceStops(t *testing.T) {
	compSrv := httptest.NewServer(observability.NewHandler(observability.Options{Name: "compliance-node", Version: "test",
		Processor: compliance.NewComplianceServiceProcessor(stubCompliance{})}))
	partSrv := httptest.NewServer(observability.NewHandler(observability.Options{Name: "partner-python", Version: "test",
		Processor: partner.NewPartnerServiceProcessor(stubPartner{})}))
	propSrv := httptest.NewServer(observability.NewHandler(observability.Options{Name: "property-go", Version: "test",
		Processor: property.NewPropertyServiceProcessor(&stubSale{})}))
	closing := ThriftClosing{
		Compliance: observability.NewThriftCaller(compSrv.URL+"/thrift", 2*time.Second),
		Partner:    observability.NewThriftCaller(partSrv.URL+"/thrift", 2*time.Second),
		Property:   observability.NewThriftCaller(propSrv.URL+"/thrift", 2*time.Second),
	}
	compSrv.Close()
	partSrv.Close()
	propSrv.Close()
	ctx := context.Background()

	var u *common.Unavailable
	_, err := closing.DocumentsApproved(ctx, rc("d"), "tx")
	if !errors.As(err, &u) || u.Dependency != "compliance-node" {
		t.Errorf("documents: %T %v", err, err)
	}
	_, _, err = closing.Tasks(ctx, rc("t"), "tx")
	if !errors.As(err, &u) || u.Dependency != "partner-python" {
		t.Errorf("tasks: %T %v", err, err)
	}
	err = closing.MarkSold(ctx, rc("s"), offerID)
	if !errors.As(err, &u) || u.Dependency != "property-go" {
		t.Errorf("sold: %T %v", err, err)
	}
}
