package domain

import (
	"fmt"
	"strings"
)

// Readiness is what a transaction still needs before its Closing milestone can be completed.
type Readiness struct {
	// OpenMilestones are the titles of the open milestones other than Closing, in template order.
	OpenMilestones    []string
	DocumentsApproved bool
	// OpenTasks name the partner tasks not done, oldest first; TotalTasks counts them all.
	OpenTasks  []string
	TotalTasks int
}

// Ready reports whether nothing is missing.
func (r Readiness) Ready() bool {
	return len(r.OpenMilestones) == 0 && r.DocumentsApproved && len(r.OpenTasks) == 0
}

// Refusal says what is missing outside the milestones, or "" when nothing is.
func (r Readiness) Refusal() string {
	var needs []string
	if !r.DocumentsApproved {
		needs = append(needs, "the compliance file approved")
	}
	if n := len(r.OpenTasks); n > 0 {
		noun := "partner tasks"
		if n == 1 {
			noun = "partner task"
		}
		needs = append(needs, fmt.Sprintf("%d %s done: %s", n, noun, strings.Join(r.OpenTasks, ", ")))
	}
	if len(needs) == 0 {
		return ""
	}
	return "Closing needs " + strings.Join(needs, " and ") + "."
}

// OpenMilestones lists the titles of the milestones not done, leaving out Closing itself.
func OpenMilestones(d Transaction) []string {
	open := []string{}
	for _, m := range d.Milestones {
		if m.Type != Closing && m.Status != Done {
			open = append(open, m.Title)
		}
	}
	return open
}
