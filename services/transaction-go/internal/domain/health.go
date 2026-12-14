package domain

import "time"

// AtRiskWindowDays: an open milestone due within this many days from today is at risk.
const AtRiskWindowDays = 2

// Health computes a milestone's health on a given day (SRS FR-DL-06, due dates and dependencies).
func Health(m Milestone, all []Milestone, today time.Time) HealthValue {
	if m.Status == Done {
		return Complete
	}
	today = DateOnly(today)
	due := DateOnly(m.Due)
	if due.Before(today) {
		return Overdue
	}
	if !due.After(today.AddDate(0, 0, AtRiskWindowDays)) {
		return AtRisk
	}
	for _, depType := range m.DependsOn {
		if dep, ok := findByType(all, depType); ok && dep.Status != Done && DateOnly(dep.Due).Before(today) {
			return AtRisk
		}
	}
	return OnTrack
}

// Summarize counts milestone outcomes for a transaction.
func Summarize(all []Milestone, today time.Time) Summary {
	s := Summary{Total: len(all)}
	for _, m := range all {
		switch Health(m, all, today) {
		case Complete:
			s.Done++
		case AtRisk:
			s.AtRisk++
		case Overdue:
			s.Overdue++
		}
	}
	return s
}

func findByType(all []Milestone, t MilestoneType) (Milestone, bool) {
	for _, m := range all {
		if m.Type == t {
			return m, true
		}
	}
	return Milestone{}, false
}
