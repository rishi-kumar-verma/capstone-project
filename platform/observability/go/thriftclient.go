package observability

import (
	"context"
	"net/http"
	"time"

	"github.com/apache/thrift/lib/go/thrift"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

// BinaryProtocol is the protocol every BrokerFlow service speaks over HTTP (ADR-002).
var BinaryProtocol thrift.TProtocolFactory = thrift.NewTBinaryProtocolFactoryConf(nil)

// ThriftCaller calls another service's Thrift endpoint (POST /thrift) with a timeout and tracing,
// passing on the request and correlation ids from the context.
type ThriftCaller struct {
	URL  string
	HTTP *http.Client
}

func NewThriftCaller(url string, timeout time.Duration) *ThriftCaller {
	return &ThriftCaller{URL: url, HTTP: &http.Client{Timeout: timeout, Transport: otelhttp.NewTransport(http.DefaultTransport)}}
}

// Transport opens a transport for one call. A transport buffers its request, so open one per call.
func (c *ThriftCaller) Transport(ctx context.Context) (thrift.TTransport, error) {
	trans, err := thrift.NewTHttpClientWithOptions(c.URL, thrift.THttpClientOptions{Client: c.HTTP})
	if err != nil {
		return nil, err
	}
	if h, ok := trans.(*thrift.THttpClient); ok {
		if id := RequestID(ctx); id != "" {
			h.SetHeader("X-Request-Id", id)
		}
		if id := CorrelationID(ctx); id != "" {
			h.SetHeader("X-Correlation-Id", id)
		}
	}
	return trans, nil
}
