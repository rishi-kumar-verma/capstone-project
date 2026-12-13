package handler

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/agentops"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform"
)

func TestHealthRoundTrip(t *testing.T) {
	opts := &platform.Options{Name: "agent-office-ops", Version: "test"}
	opts.Processor = agentops.NewAgentOpsServiceProcessor(New(opts))
	srv := httptest.NewServer(platform.NewHandler(*opts))
	defer srv.Close()

	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	client := agentops.NewAgentOpsServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
	got, err := client.Health(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got.Service != "agent-office-ops" || got.State != common.HealthState_OK {
		t.Errorf("health = %+v", got)
	}
}
