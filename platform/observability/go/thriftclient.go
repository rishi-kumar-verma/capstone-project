package observability

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/apache/thrift/lib/go/thrift"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"

	"brokerflow/contracts/gen/common"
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

// DependencyError is what a service answers when its call to another service fails (ADR-010). A declared
// exception (NotFound, Conflict, ...) is passed on as it is; anything else (a timeout, a refused connection,
// the other service's internal error) becomes common.Unavailable naming the dependency.
func DependencyError(dependency string, err error) error {
	if err == nil {
		return nil
	}
	var declared thrift.TException
	if errors.As(err, &declared) && declared.TExceptionType() == thrift.TExceptionTypeCompiled {
		return err
	}
	return &common.Unavailable{Message: dependency + " did not answer", Dependency: dependency}
}
