package domain

import (
	"slices"
	"testing"
)

func TestBuildMilestones_StandardTemplate(t *testing.T) {
	got := BuildMilestones(date(t, "2027-01-04"), date(t, "2027-02-15"))

	want := []struct {
		typ  MilestoneType
		due  string
		deps []MilestoneType
	}{
		{EarnestMoney, "2027-01-07", nil},
		{Inspection, "2027-01-14", nil},
		{Appraisal, "2027-01-25", nil},
		{Financing, "2027-02-05", []MilestoneType{Appraisal}},
		{FinalWalkthrough, "2027-02-14", []MilestoneType{Inspection}},
		{Closing, "2027-02-15", []MilestoneType{EarnestMoney, Inspection, Appraisal, Financing, FinalWalkthrough}},
	}
	if len(got) != len(want) {
		t.Fatalf("got %d milestones, want %d", len(got), len(want))
	}
	for i, w := range want {
		g := got[i]
		if g.Type != w.typ {
			t.Errorf("[%d] type = %v, want %v", i, g.Type, w.typ)
		}
		if FormatDate(g.Due) != w.due {
			t.Errorf("[%d] %v due = %s, want %s", i, w.typ, FormatDate(g.Due), w.due)
		}
		if !slices.Equal(g.DependsOn, w.deps) {
			t.Errorf("[%d] %v deps = %v, want %v", i, w.typ, g.DependsOn, w.deps)
		}
		if g.OwnerRole != "coordinator" {
			t.Errorf("[%d] owner = %q, want coordinator", i, g.OwnerRole)
		}
		if g.Title == "" {
			t.Errorf("[%d] empty title", i)
		}
	}
}

func TestBuildMilestones_ClampsDueDatesToTransactionWindow(t *testing.T) {
	accepted, closing := date(t, "2027-03-01"), date(t, "2027-03-15")
	got := BuildMilestones(accepted, closing)

	for _, m := range got {
		if m.Due.Before(accepted) || m.Due.After(closing) {
			t.Errorf("%v due %s outside [%s, %s]", m.Type, FormatDate(m.Due), FormatDate(accepted), FormatDate(closing))
		}
	}
	// Appraisal would be 2027-03-22 (A+21) and must be clamped to the closing date.
	if FormatDate(got[2].Due) != "2027-03-15" {
		t.Errorf("appraisal due = %s, want 2027-03-15", FormatDate(got[2].Due))
	}
}
