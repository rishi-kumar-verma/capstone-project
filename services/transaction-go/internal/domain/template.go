package domain

import "time"

// MilestoneSpec is one milestone produced by the standard template.
type MilestoneSpec struct {
	Type      MilestoneType
	Title     string
	Due       time.Time
	OwnerRole string
	DependsOn []MilestoneType
}

type templateRow struct {
	typ   MilestoneType
	title string
	due   func(accepted, closing time.Time) time.Time
	deps  []MilestoneType
}

// standardTemplate is the deadline rule set from the design spec (§13).
var standardTemplate = []templateRow{
	{EarnestMoney, "Earnest money deposit", func(a, _ time.Time) time.Time { return a.AddDate(0, 0, 3) }, nil},
	{Inspection, "Home inspection", func(a, _ time.Time) time.Time { return a.AddDate(0, 0, 10) }, nil},
	{Appraisal, "Appraisal", func(a, _ time.Time) time.Time { return a.AddDate(0, 0, 21) }, nil},
	{Financing, "Financing approval", func(_, c time.Time) time.Time { return c.AddDate(0, 0, -10) }, []MilestoneType{Appraisal}},
	{FinalWalkthrough, "Final walkthrough", func(_, c time.Time) time.Time { return c.AddDate(0, 0, -1) }, []MilestoneType{Inspection}},
	{Closing, "Closing", func(_, c time.Time) time.Time { return c },
		[]MilestoneType{EarnestMoney, Inspection, Appraisal, Financing, FinalWalkthrough}},
}

// OwnerRoleCoordinator owns every milestone of the standard template.
const OwnerRoleCoordinator = "coordinator"

// BuildMilestones applies the standard template to a transaction window, clamping due dates to [accepted, closing].
func BuildMilestones(accepted, closing time.Time) []MilestoneSpec {
	accepted, closing = DateOnly(accepted), DateOnly(closing)
	specs := make([]MilestoneSpec, 0, len(standardTemplate))
	for _, row := range standardTemplate {
		specs = append(specs, MilestoneSpec{
			Type:      row.typ,
			Title:     row.title,
			Due:       clamp(row.due(accepted, closing), accepted, closing),
			OwnerRole: OwnerRoleCoordinator,
			DependsOn: row.deps,
		})
	}
	return specs
}

func clamp(t, lo, hi time.Time) time.Time {
	if t.Before(lo) {
		return lo
	}
	if t.After(hi) {
		return hi
	}
	return t
}
