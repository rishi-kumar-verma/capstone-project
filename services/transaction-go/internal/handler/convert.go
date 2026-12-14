package handler

import "math"

// enumCode narrows a Thrift enum value (an int64 on the wire) to the domain's int16 code. Values
// out of range become 0, which no enum uses, so validation rejects them instead of wrapping to a
// valid code.
func enumCode(v int64) int16 {
	if v < math.MinInt16 || v > math.MaxInt16 {
		return 0
	}
	return int16(v)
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
