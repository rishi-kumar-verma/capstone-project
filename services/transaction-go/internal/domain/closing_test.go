package domain

import "testing"

func TestReadiness(t *testing.T) {
	tests := []struct {
		name    string
		r       Readiness
		ready   bool
		refusal string
	}{
		{"nothing missing", Readiness{DocumentsApproved: true, TotalTasks: 2}, true, ""},
		{"no tasks at all", Readiness{DocumentsApproved: true}, true, ""},
		{"documents only", Readiness{TotalTasks: 1}, false, "Closing needs the compliance file approved."},
		{"one task", Readiness{DocumentsApproved: true, OpenTasks: []string{"Loan approval (First Bank)"}, TotalTasks: 2}, false,
			"Closing needs 1 partner task done: Loan approval (First Bank)."},
		{"documents and tasks", Readiness{OpenTasks: []string{"A (X)", "B (Y)"}, TotalTasks: 2}, false,
			"Closing needs the compliance file approved and 2 partner tasks done: A (X), B (Y)."},
		{"an open milestone alone", Readiness{OpenMilestones: []string{"Appraisal"}, DocumentsApproved: true}, false, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.r.Ready(); got != tt.ready {
				t.Errorf("Ready() = %v, want %v", got, tt.ready)
			}
			if got := tt.r.Refusal(); got != tt.refusal {
				t.Errorf("Refusal() = %q, want %q", got, tt.refusal)
			}
		})
	}
}

func TestOpenMilestones(t *testing.T) {
	d := Transaction{Milestones: []Milestone{
		{Type: EarnestMoney, Title: "Earnest money", Status: Done},
		{Type: Inspection, Title: "Inspection", Status: Pending},
		{Type: Appraisal, Title: "Appraisal", Status: Pending},
		{Type: Closing, Title: "Closing", Status: Pending},
	}}
	got := OpenMilestones(d)
	if len(got) != 2 || got[0] != "Inspection" || got[1] != "Appraisal" {
		t.Errorf("OpenMilestones = %v, want Inspection then Appraisal (Closing and done ones left out)", got)
	}
	if got := OpenMilestones(Transaction{}); len(got) != 0 {
		t.Errorf("no milestones: %v", got)
	}
}
