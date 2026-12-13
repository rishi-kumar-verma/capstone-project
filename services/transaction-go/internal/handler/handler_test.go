package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/deal"
	"brokerflow/platform/observability"
	"brokerflow/transaction-go/internal/store"
)

// fixed "today" inside the standard test deal window (accepted 2027-01-04, closing 2027-02-15)
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

func rc(requestID string) *common.RequestContext {
	return &common.RequestContext{RequestId: requestID, UserId: "coord-1", Role: "coordinator"}
}

func validRequest() *deal.CreateDealRequest {
	email := "alex@example.com"
	return &deal.CreateDealRequest{
		PropertyAddress: "12 Harbour St",
		Office:          "Downtown",
		AcceptedDate:    "2027-01-04",
		ClosingDate:     "2027-02-15",
		Parties: []*deal.Party{
			{Role: deal.PartyRole_BUYER, Name: "Alex Buyer", Email: &email},
			{Role: deal.PartyRole_SELLER, Name: "Sam Seller"},
		},
	}
}

// newClient serves the handler over real HTTP and returns a generated Thrift client (contract round-trip).
func newClient(t *testing.T) *deal.DealServiceClient {
	t.Helper()
	opts := &observability.Options{Name: "transaction-go", Version: "test"}
	opts.Processor = deal.NewDealServiceProcessor(New(store.NewMemory(), opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return deal.NewDealServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
}

func TestHealth(t *testing.T) {
	got, err := newClient(t).Health(context.Background())
	if err != nil || got.Service != "transaction-go" || got.State != common.HealthState_OK {
		t.Fatalf("health = %+v err=%v", got, err)
	}
}

func TestCreateDeal(t *testing.T) {
	ctx := context.Background()
	got, err := newClient(t).CreateDeal(ctx, rc("r1"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != deal.DealStatus_ACTIVE || got.CoordinatorId != "coord-1" || len(got.Milestones) != 6 {
		t.Fatalf("unexpected deal: %+v", got)
	}
	first := got.Milestones[0]
	if first.Type != deal.MilestoneType_EARNEST_MONEY || first.DueDate != "2027-01-07" ||
		first.Status != deal.MilestoneStatus_PENDING || first.Health != deal.MilestoneHealth_AT_RISK {
		t.Errorf("earnest money milestone: %+v", first)
	}
	if got.Summary.Total != 6 || got.Summary.AtRisk != 1 {
		t.Errorf("summary: %+v", got.Summary)
	}
	if got.Parties[0].GetEmail() != "alex@example.com" || got.Parties[1].Email != nil {
		t.Errorf("parties: %+v", got.Parties)
	}
}

func TestCreateDeal_IdempotentOnRequestID(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	a, err := c.CreateDeal(ctx, rc("same"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.CreateDeal(ctx, rc("same"), validRequest())
	if err != nil || a.ID != b.ID {
		t.Errorf("ids %s vs %s err=%v", a.ID, b.ID, err)
	}
}

func TestCreateDeal_Validation(t *testing.T) {
	req := validRequest()
	req.ClosingDate = "2027-01-10"
	req.Office = ""
	_, err := newClient(t).CreateDeal(context.Background(), rc("r2"), req)
	var verr *common.ValidationError
	if !errors.As(err, &verr) {
		t.Fatalf("err = %T %v, want ValidationError", err, err)
	}
	fields := map[string]bool{}
	for _, f := range verr.Fields {
		fields[f.Field] = true
	}
	if !fields["closingDate"] || !fields["office"] {
		t.Errorf("fields = %v", verr.Fields)
	}
}

func TestGetDeal_NotFound(t *testing.T) {
	_, err := newClient(t).GetDeal(context.Background(), rc("r3"), "does-not-exist")
	var nf *common.NotFound
	if !errors.As(err, &nf) {
		t.Fatalf("err = %T %v, want NotFound", err, err)
	}
}

func TestCompleteMilestone(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	d, err := c.CreateDeal(ctx, rc("r4"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	byType := map[deal.MilestoneType]string{}
	for _, m := range d.Milestones {
		byType[m.Type] = m.ID
	}
	complete := func(typ deal.MilestoneType) (*deal.Deal, error) {
		ev := "evidence for " + typ.String()
		return c.CompleteMilestone(ctx, rc("c-"+typ.String()), &deal.CompleteMilestoneRequest{
			DealId: d.ID, MilestoneId: byType[typ], Evidence: &ev,
		})
	}

	_, err = complete(deal.MilestoneType_FINANCING)
	var conflict *common.Conflict
	if !errors.As(err, &conflict) {
		t.Fatalf("financing before appraisal: err = %T %v, want Conflict", err, err)
	}

	for _, typ := range []deal.MilestoneType{
		deal.MilestoneType_EARNEST_MONEY, deal.MilestoneType_INSPECTION, deal.MilestoneType_APPRAISAL,
		deal.MilestoneType_FINANCING, deal.MilestoneType_FINAL_WALKTHROUGH, deal.MilestoneType_CLOSING,
	} {
		if d, err = complete(typ); err != nil {
			t.Fatalf("complete %v: %v", typ, err)
		}
	}
	if d.Status != deal.DealStatus_CLOSED || d.Summary.Done != 6 {
		t.Errorf("deal after closing: status=%v summary=%+v", d.Status, d.Summary)
	}
	if m := d.Milestones[0]; m.Health != deal.MilestoneHealth_COMPLETE || m.GetCompletedBy() != "coord-1" || m.GetCompletedAt() == "" {
		t.Errorf("completed milestone: %+v", m)
	}

	_, err = c.CompleteMilestone(ctx, rc("x"), &deal.CompleteMilestoneRequest{DealId: d.ID, MilestoneId: "nope"})
	var nf *common.NotFound
	if !errors.As(err, &nf) {
		t.Errorf("unknown milestone: err = %T %v", err, err)
	}
	_, err = c.CompleteMilestone(ctx, rc("y"), &deal.CompleteMilestoneRequest{DealId: "missing", MilestoneId: "nope"})
	if !errors.As(err, &nf) {
		t.Errorf("unknown deal: err = %T %v", err, err)
	}
}

func TestListDeals(t *testing.T) {
	ctx := context.Background()
	c := newClient(t)
	for i, addr := range []string{"1 Oak Ave", "2 Oak Ave", "3 Pine Rd"} {
		req := validRequest()
		req.PropertyAddress = addr
		if _, err := c.CreateDeal(ctx, rc(string(rune('a'+i))), req); err != nil {
			t.Fatal(err)
		}
	}
	q := "oak"
	page, err := c.ListDeals(ctx, rc("l1"), &deal.DealFilter{Query: &q}, &common.PageRequest{Page: 1, PageSize: 1})
	if err != nil {
		t.Fatal(err)
	}
	if page.Page.Total != 2 || len(page.Items) != 1 || page.Items[0].PropertyAddress != "2 Oak Ave" {
		t.Errorf("page = %+v items=%d", page.Page, len(page.Items))
	}
	closed := deal.DealStatus_CLOSED
	page, err = c.ListDeals(ctx, rc("l2"), &deal.DealFilter{Status: &closed}, &common.PageRequest{Page: 0, PageSize: 500})
	if err != nil || page.Page.Total != 0 || page.Page.Page != 1 || page.Page.PageSize != maxPageSize {
		t.Errorf("clamped paging = %+v err=%v", page.Page, err)
	}
}
