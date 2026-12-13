package handler

import (
	"context"
	"net/http/httptest"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

func TestHealthRoundTrip(t *testing.T) {
	opts := &observability.Options{Name: "property-go", Version: "test"}
	opts.Processor = property.NewPropertyServiceProcessor(New(opts))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	defer srv.Close()

	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	client := property.NewPropertyServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
	got, err := client.Health(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got.Service != "property-go" || got.State != common.HealthState_OK {
		t.Errorf("health = %+v", got)
	}
}
