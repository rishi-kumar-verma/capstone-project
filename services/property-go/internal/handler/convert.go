package handler

import (
	"math"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/property-go/internal/store"
)

const maxPageSize = 100

// pageOf reads a page request: the page from 1, the size from 1 to 100 (default 20).
func pageOf(page *common.PageRequest) (int, int) {
	p, size := 1, 20
	if page != nil {
		p, size = int(page.Page), int(page.PageSize)
	}
	return max(p, 1), min(max(size, 1), maxPageSize)
}

// count32 converts a count to Thrift's i32, saturating instead of wrapping.
func count32(n int) int32 {
	if n < 0 {
		return 0
	}
	if n > math.MaxInt32 {
		return math.MaxInt32
	}
	return int32(n)
}

func int32Of(n *int) *int32 {
	if n == nil {
		return nil
	}
	v := count32(*n)
	return &v
}

func intOf(n *int32) *int {
	if n == nil {
		return nil
	}
	v := int(*n)
	return &v
}

func ptr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func rfc3339(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// scopeOf reads the caller's resource scope from the request context. The gateway sets it from the
// permission matrix. Absent or "all" is unrestricted; any other value fails closed to "own".
func scopeOf(rc *common.RequestContext) store.Scope {
	if rc == nil {
		return store.All
	}
	switch rc.GetScope() {
	case "", "all":
		return store.All
	default:
		return store.Scope{Own: true, Email: rc.GetEmail()}
	}
}
