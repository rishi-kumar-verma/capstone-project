package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

// stubBackoffice serves only findAgentByEmail; the embedded interface is nil.
type stubBackoffice struct {
	backoffice.BackofficeService
	agent *backoffice.Agent
}

func (s stubBackoffice) FindAgentByEmail(_ context.Context, _ *common.RequestContext, email string) (*backoffice.Agent, error) {
	if s.agent != nil && s.agent.Email == email {
		return s.agent, nil
	}
	return nil, &common.NotFound{Message: "agent not found"}
}

func TestBackofficeAgents(t *testing.T) {
	licensed := agent("Riley Agent", rileyEmail, backoffice.LicenseStatus_VERIFIED)
	opts := observability.Options{Name: "backoffice-go", Version: "test",
		Processor: backoffice.NewBackofficeServiceProcessor(stubBackoffice{agent: licensed})}
	srv := httptest.NewServer(observability.NewHandler(opts))
	agents := BackofficeAgents{Caller: observability.NewThriftCaller(srv.URL+"/thrift", 2*time.Second)}
	ctx := context.Background()

	got, err := agents.FindByEmail(ctx, riley, rileyEmail)
	if err != nil || got.Name != "Riley Agent" || !got.MayList {
		t.Fatalf("found = %+v, %v", got, err)
	}
	var notFound *common.NotFound
	if _, err := agents.FindByEmail(ctx, riley, "nobody@brokerflow.example"); !errors.As(err, &notFound) {
		t.Errorf("unknown agent: %v", err)
	}
	srv.Close()
	var unavailable *common.Unavailable
	if _, err := agents.FindByEmail(ctx, riley, rileyEmail); !errors.As(err, &unavailable) || unavailable.Dependency != "backoffice-go" {
		t.Errorf("backoffice-go stopped: %v", err)
	}
}
