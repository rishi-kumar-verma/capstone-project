package domain

import (
	"testing"
	"time"
)

func date(t *testing.T, s string) time.Time {
	t.Helper()
	d, err := ParseDate(s)
	if err != nil {
		t.Fatalf("bad test date %q: %v", s, err)
	}
	return d
}

func milestone(t *testing.T, typ MilestoneType, due string, status MilestoneStatus, deps ...MilestoneType) Milestone {
	t.Helper()
	return Milestone{ID: typ.String(), Type: typ, Due: date(t, due), Status: status, DependsOn: deps}
}
