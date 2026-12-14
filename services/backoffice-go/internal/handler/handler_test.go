package handler

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

func TestHealthRoundTrip(t *testing.T) {
	opts := &observability.Options{Name: "backoffice-go", Version: "test"}
	opts.Processor = backoffice.NewBackofficeServiceProcessor(New(opts))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	defer srv.Close()

	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	client := backoffice.NewBackofficeServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
	got, err := client.Health(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got.Service != "backoffice-go" || got.State != common.HealthState_OK {
		t.Errorf("health = %+v", got)
	}
}
