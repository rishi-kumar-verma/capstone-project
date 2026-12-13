package domain

import (
	"errors"
	"testing"
	"time"
)

func newTransaction(t *testing.T) *Transaction {
	t.Helper()
	d := &Transaction{ID: "d1", Status: Active}
	for _, spec := range BuildMilestones(date(t, "2027-01-04"), date(t, "2027-02-15")) {
		d.Milestones = append(d.Milestones, Milestone{
			ID: spec.Type.String(), Type: spec.Type, Title: spec.Title, Due: spec.Due,
			OwnerRole: spec.OwnerRole, Status: Pending, DependsOn: spec.DependsOn,
		})
	}
	return d
}

var now = time.Date(2027, 1, 5, 9, 30, 0, 0, time.UTC)

func TestComplete_BlockedByOpenDependency(t *testing.T) {
	d := newTransaction(t)
	_, err := CompleteMilestone(d, Financing.String(), "u1", "", now)
	if !errors.Is(err, ErrDependenciesOpen) {
		t.Fatalf("err = %v, want ErrDependenciesOpen", err)
	}
}

func TestComplete_SetsDoneAndAudit(t *testing.T) {
	d := newTransaction(t)
	changed, err := CompleteMilestone(d, EarnestMoney.String(), "coord-1", "receipt #42", now)
	if err != nil || !changed {
		t.Fatalf("changed=%v err=%v", changed, err)
	}
	m := d.Milestones[0]
	if m.Status != Done || m.CompletedBy != "coord-1" || m.Evidence != "receipt #42" || m.CompletedAt == nil {
		t.Errorf("milestone not completed correctly: %+v", m)
	}
}

func TestComplete_IsIdempotent(t *testing.T) {
	d := newTransaction(t)
	if _, err := CompleteMilestone(d, EarnestMoney.String(), "u1", "", now); err != nil {
		t.Fatal(err)
	}
	changed, err := CompleteMilestone(d, EarnestMoney.String(), "u2", "", now)
	if err != nil || changed {
		t.Errorf("second completion: changed=%v err=%v", changed, err)
	}
	if d.Milestones[0].CompletedBy != "u1" {
		t.Errorf("second completion overwrote audit: %+v", d.Milestones[0])
	}
}

func TestComplete_UnknownMilestone(t *testing.T) {
	_, err := CompleteMilestone(newTransaction(t), "nope", "u1", "", now)
	if !errors.Is(err, ErrMilestoneNotFound) {
		t.Errorf("err = %v, want ErrMilestoneNotFound", err)
	}
}

func TestComplete_ClosingClosesTransaction(t *testing.T) {
	d := newTransaction(t)
	for _, typ := range []MilestoneType{EarnestMoney, Inspection, Appraisal, Financing, FinalWalkthrough, Closing} {
		if _, err := CompleteMilestone(d, typ.String(), "u1", "", now); err != nil {
			t.Fatalf("complete %v: %v", typ, err)
		}
	}
	if d.Status != Closed {
		t.Errorf("transaction status = %v, want Closed", d.Status)
	}
}

func TestComplete_RejectsClosedTransaction(t *testing.T) {
	d := newTransaction(t)
	d.Status = Cancelled
	_, err := CompleteMilestone(d, EarnestMoney.String(), "u1", "", now)
	if !errors.Is(err, ErrTransactionNotActive) {
		t.Errorf("err = %v, want ErrTransactionNotActive", err)
	}
}
