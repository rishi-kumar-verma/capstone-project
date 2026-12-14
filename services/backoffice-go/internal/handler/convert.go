package handler

import (
	"math"

	"brokerflow/contracts/gen/common"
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

func ptr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
