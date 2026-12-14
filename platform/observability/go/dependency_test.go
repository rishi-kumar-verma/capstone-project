package observability

import (
	"context"
	"errors"
	"testing"

	"github.com/apache/thrift/lib/go/thrift"

	"brokerflow/contracts/gen/common"
)

func TestDependencyError(t *testing.T) {
	if DependencyError("backoffice-go", nil) != nil {
		t.Fatal("a nil error must stay nil")
	}
	notFound := &common.NotFound{Message: "agent not found"}
	if got := DependencyError("backoffice-go", notFound); got != notFound {
		t.Errorf("a declared exception was changed: %v", got)
	}
	failures := map[string]error{
		"timeout":     thrift.NewTTransportExceptionFromError(context.DeadlineExceeded),
		"application": thrift.NewTApplicationException(thrift.INTERNAL_ERROR, "boom"),
		"plain":       errors.New("connection refused"),
	}
	for name, err := range failures {
		var unavailable *common.Unavailable
		got := DependencyError("backoffice-go", err)
		if !errors.As(got, &unavailable) || unavailable.Dependency != "backoffice-go" || unavailable.Message == "" {
			t.Errorf("%s: got %v, want Unavailable naming backoffice-go", name, got)
		}
	}
}
