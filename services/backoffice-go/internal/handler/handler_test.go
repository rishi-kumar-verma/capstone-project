package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/backoffice-go/internal/store"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

// A fixed "today": the test licenses expire in 2028.
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

// newClient serves the handler over real HTTP and returns a generated Thrift client (contract round-trip).
func newClient(t *testing.T) (*backoffice.BackofficeServiceClient, *store.Memory) {
	t.Helper()
	mem := store.NewMemory()
	opts := &observability.Options{Name: "backoffice-go", Version: "test"}
	opts.Processor = backoffice.NewBackofficeServiceProcessor(New(mem, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return backoffice.NewBackofficeServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil)), mem
}

func caller(userID, role string) *common.RequestContext {
	return &common.RequestContext{RequestId: "req-" + userID, UserId: userID, Role: role}
}

var (
	officeManager = caller("u-office", "office_manager")
	broker        = caller("u-broker", "managing_broker")
)

func onboardRequest(email, number string) *backoffice.OnboardAgentRequest {
	return &backoffice.OnboardAgentRequest{
		Name: "Riley Agent", Email: email, OfficeId: store.SeededOffices[0].ID,
		License: &backoffice.LicenseInput{State: "TX", Number: number, ExpiresOn: "2028-06-30"},
	}
}

// fieldErrors returns a ValidationError's field messages by field.
func fieldErrors(err error) map[string]string {
	out := map[string]string{}
	var invalid *common.ValidationError
	if errors.As(err, &invalid) {
		for _, f := range invalid.Fields {
			out[f.Field] = f.Message
		}
	}
	return out
}

func conflictMessage(err error) string {
	var conflict *common.Conflict
	if errors.As(err, &conflict) {
		return conflict.Message
	}
	return ""
}

func isNotFound(err error) bool {
	var notFound *common.NotFound
	return errors.As(err, &notFound)
}

func onboard(t *testing.T, c *backoffice.BackofficeServiceClient, email, number string) *backoffice.Agent {
	t.Helper()
	a, err := c.OnboardAgent(context.Background(), officeManager, onboardRequest(email, number))
	if err != nil {
		t.Fatal(err)
	}
	return a
}

func TestHealth(t *testing.T) {
	c, _ := newClient(t)
	got, err := c.Health(context.Background())
	if err != nil || got.Service != "backoffice-go" || got.State != common.HealthState_OK {
		t.Fatalf("health = %+v, %v", got, err)
	}
}

func TestListOffices(t *testing.T) {
	c, _ := newClient(t)
	got, err := c.ListOffices(context.Background(), officeManager)
	if err != nil || len(got) != 3 || got[0].Name != "Downtown" || got[0].ID != store.SeededOffices[0].ID {
		t.Fatalf("offices = %+v, %v", got, err)
	}
}

func TestOnboardAgent(t *testing.T) {
	c, mem := newClient(t)
	got := onboard(t, c, " Agent@BrokerFlow.example ", "TX-1")
	if got.Email != "agent@brokerflow.example" || got.Status != backoffice.AgentStatus_ONBOARDING || got.MayList ||
		got.Office.Name != "Downtown" || got.CreatedAt == "" {
		t.Errorf("agent = %+v", got)
	}
	if got.License.Status != backoffice.LicenseStatus_PENDING || got.License.ExpiresOn != "2028-06-30" || got.License.DecidedAt != nil {
		t.Errorf("license = %+v", got.License)
	}
	events := mem.AuditEvents()
	if len(events) != 1 {
		t.Fatalf("events = %+v", events)
	}
	e := events[0]
	if e.Action != "agent.onboard" || e.ResourceType != "agent" || e.ResourceID != got.ID || e.ActorID != "u-office" ||
		e.Details["email"] != "agent@brokerflow.example" || e.Details["office"] != "Downtown" || e.Details["licenseState"] != "TX" {
		t.Errorf("event = %+v", e)
	}
}

func TestOnboardAgent_FieldErrors(t *testing.T) {
	c, _ := newClient(t)
	ctx := context.Background()
	bad := &backoffice.OnboardAgentRequest{Name: "", Email: "riley", OfficeId: "nope",
		License: &backoffice.LicenseInput{State: "Texas", Number: "", ExpiresOn: "2026-01-01"}}
	_, err := c.OnboardAgent(ctx, officeManager, bad)
	got := fieldErrors(err)
	for _, field := range []string{"name", "email", "officeId", "license.state", "license.number", "license.expiresOn"} {
		if got[field] == "" {
			t.Errorf("no error for %s in %v", field, got)
		}
	}

	onboard(t, c, "riley@brokerflow.example", "TX-1")
	_, err = c.OnboardAgent(ctx, officeManager, onboardRequest("RILEY@brokerflow.example", "TX-2"))
	if fieldErrors(err)["email"] != "An agent with this email is already onboarded." {
		t.Errorf("same email: %v", err)
	}
	_, err = c.OnboardAgent(ctx, officeManager, onboardRequest("casey@brokerflow.example", "TX-1"))
	if fieldErrors(err)["license.number"] != "This license number is already registered in this state." {
		t.Errorf("same license: %v", err)
	}
}

func TestVerifyLicense(t *testing.T) {
	c, mem := newClient(t)
	ctx := context.Background()
	a := onboard(t, c, "riley@brokerflow.example", "TX-1")
	got, err := c.VerifyLicense(ctx, broker, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != backoffice.AgentStatus_ACTIVE || got.License.Status != backoffice.LicenseStatus_VERIFIED || !got.MayList ||
		got.License.GetDecidedBy() != "u-broker" || got.License.GetDecidedAt() == "" {
		t.Errorf("after verify: %+v / %+v", got, got.License)
	}
	if _, err := c.VerifyLicense(ctx, broker, a.ID); conflictMessage(err) != "Only a pending license can be verified or rejected." {
		t.Errorf("verifying twice: %v", err)
	}
	for _, id := range []string{"00000000-0000-4000-8000-00000000abcd", "not-a-uuid"} {
		if _, err := c.VerifyLicense(ctx, broker, id); !isNotFound(err) {
			t.Errorf("verify %s: %v", id, err)
		}
	}
	events := mem.AuditEvents()
	if last := events[len(events)-1]; last.Action != "license.verify" || last.ActorID != "u-broker" || last.Details["licenseNumber"] != "TX-1" {
		t.Errorf("event = %+v", last)
	}
}

func TestRejectAndCorrect(t *testing.T) {
	c, mem := newClient(t)
	ctx := context.Background()
	a := onboard(t, c, "riley@brokerflow.example", "TX-1")
	corrected := &backoffice.LicenseInput{State: "tx", Number: "TX-2", ExpiresOn: "2028-06-30"}
	if _, err := c.UpdateLicense(ctx, officeManager, a.ID, corrected); conflictMessage(err) != "Only a rejected license can be corrected." {
		t.Errorf("correcting a pending license: %v", err)
	}
	if _, err := c.RejectLicense(ctx, broker, a.ID, " "); fieldErrors(err)["reason"] != "Give a reason." {
		t.Errorf("blank reason: %v", err)
	}
	got, err := c.RejectLicense(ctx, broker, a.ID, "Number does not match the state register")
	if err != nil || got.License.Status != backoffice.LicenseStatus_REJECTED ||
		got.License.GetRejectionReason() != "Number does not match the state register" || got.Status != backoffice.AgentStatus_ONBOARDING {
		t.Fatalf("after reject: %+v, %v", got, err)
	}
	if _, err := c.UpdateLicense(ctx, officeManager, a.ID, &backoffice.LicenseInput{State: "T", Number: "TX-2", ExpiresOn: "2028-06-30"}); fieldErrors(err)["state"] == "" {
		t.Errorf("bad corrected license: %v", err)
	}
	got, err = c.UpdateLicense(ctx, officeManager, a.ID, corrected)
	if err != nil || got.License.Status != backoffice.LicenseStatus_PENDING || got.License.Number != "TX-2" ||
		got.License.State != "TX" || got.License.RejectionReason != nil {
		t.Fatalf("after correct: %+v, %v", got, err)
	}
	actions := []string{}
	for _, e := range mem.AuditEvents() {
		actions = append(actions, e.Action)
	}
	if len(actions) != 3 || actions[1] != "license.reject" || actions[2] != "license.update" {
		t.Errorf("actions = %v", actions)
	}
}

func TestListAndFindAgents(t *testing.T) {
	c, _ := newClient(t)
	ctx := context.Background()
	onboard(t, c, "a@brokerflow.example", "TX-1")
	b := onboard(t, c, "b@brokerflow.example", "TX-2")
	onboard(t, c, "c@brokerflow.example", "TX-3")
	if _, err := c.VerifyLicense(ctx, broker, b.ID); err != nil {
		t.Fatal(err)
	}

	all, err := c.ListAgents(ctx, officeManager, nil, nil)
	if err != nil || all.Page.Total != 3 || len(all.Items) != 3 || all.Items[0].Email != "c@brokerflow.example" {
		t.Fatalf("all = %+v, %v", all, err)
	}
	active := backoffice.AgentStatus_ACTIVE
	got, _ := c.ListAgents(ctx, officeManager, &backoffice.AgentFilter{Status: &active}, nil)
	if got.Page.Total != 1 || got.Items[0].ID != b.ID {
		t.Errorf("active = %+v", got)
	}
	query := "B@BROKER"
	got, _ = c.ListAgents(ctx, officeManager, &backoffice.AgentFilter{Query: &query}, nil)
	if got.Page.Total != 1 || got.Items[0].ID != b.ID {
		t.Errorf("by text = %+v", got)
	}
	unknown := backoffice.AgentStatus(9)
	got, _ = c.ListAgents(ctx, officeManager, &backoffice.AgentFilter{Status: &unknown}, nil)
	if got.Page.Total != 0 || len(got.Items) != 0 {
		t.Errorf("unknown status = %+v", got)
	}
	got, _ = c.ListAgents(ctx, officeManager, nil, &common.PageRequest{Page: 2, PageSize: 2})
	if len(got.Items) != 1 || got.Page.Page != 2 || got.Page.PageSize != 2 {
		t.Errorf("page 2 = %+v", got)
	}

	found, err := c.FindAgentByEmail(ctx, officeManager, " B@brokerflow.example ")
	if err != nil || found.ID != b.ID {
		t.Errorf("find = %+v, %v", found, err)
	}
	if _, err := c.FindAgentByEmail(ctx, officeManager, "nobody@brokerflow.example"); !isNotFound(err) {
		t.Errorf("find unknown: %v", err)
	}
	if one, err := c.GetAgent(ctx, officeManager, b.ID); err != nil || one.Email != "b@brokerflow.example" {
		t.Errorf("get = %+v, %v", one, err)
	}
	if _, err := c.GetAgent(ctx, officeManager, "not-a-uuid"); !isNotFound(err) {
		t.Errorf("get malformed: %v", err)
	}
}
