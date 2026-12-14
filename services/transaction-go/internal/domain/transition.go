package domain

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	ErrMilestoneNotFound    = errors.New("milestone not found")
	ErrDependenciesOpen     = errors.New("milestone dependencies are not complete")
	ErrTransactionNotActive = errors.New("transaction is not active")
)

// CompleteMilestone marks a milestone done. It is idempotent: completing a done milestone returns changed=false.
// Completing the Closing milestone closes the transaction.
func CompleteMilestone(d *Transaction, milestoneID, by, evidence string, now time.Time) (changed bool, err error) {
	idx := -1
	for i := range d.Milestones {
		if d.Milestones[i].ID == milestoneID {
			idx = i
			break
		}
	}
	if idx < 0 {
		return false, fmt.Errorf("%w: %s", ErrMilestoneNotFound, milestoneID)
	}
	target := &d.Milestones[idx]
	if target.Status == Done {
		return false, nil
	}
	if d.Status != Active {
		return false, ErrTransactionNotActive
	}
	if err := CanComplete(*target, d.Milestones); err != nil {
		return false, err
	}

	at := now.UTC()
	target.Status = Done
	target.CompletedAt = &at
	target.CompletedBy = by
	target.Evidence = strings.TrimSpace(evidence)
	if target.Type == Closing {
		d.Status = Closed
	}
	return true, nil
}

// CanComplete reports whether every dependency of target is done.
func CanComplete(target Milestone, all []Milestone) error {
	var open []string
	for _, depType := range target.DependsOn {
		if dep, ok := findByType(all, depType); ok && dep.Status != Done {
			open = append(open, dep.Title)
		}
	}
	if len(open) > 0 {
		return fmt.Errorf("%w: %s", ErrDependenciesOpen, strings.Join(open, ", "))
	}
	return nil
}
