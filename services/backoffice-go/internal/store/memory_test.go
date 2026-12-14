package store

import (
	"testing"

	"brokerflow/platform/observability/audit"
)

func TestMemoryStore(t *testing.T) {
	runStoreContract(t, func(*testing.T) (Store, func() []audit.Event) {
		m := NewMemory()
		return m, m.AuditEvents
	})
}
