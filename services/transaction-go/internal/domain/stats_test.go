package domain

import (
	"maps"
	"testing"
)

func TestComputeStats(t *testing.T) {
	today := date(t, "2027-01-10")
	active := Transaction{Status: Active, Milestones: []Milestone{
		milestone(t, EarnestMoney, "2027-01-05", Done),        // complete
		milestone(t, Inspection, "2027-01-09", Pending),       // overdue
		milestone(t, Appraisal, "2027-01-11", Pending),        // at risk (due within two days)
		milestone(t, Financing, "2027-02-01", Pending),        // on track
		milestone(t, FinalWalkthrough, "2027-02-10", Pending), // on track
	}}
	closed := Transaction{Status: Closed, Milestones: []Milestone{
		milestone(t, Inspection, "2027-01-01", Pending), // ignored: not ACTIVE
	}}
	cancelled := Transaction{Status: Cancelled}

	got := ComputeStats([]Transaction{active, closed, cancelled, active}, today)

	wantStatus := map[TransactionStatus]int{Active: 2, Closed: 1, Cancelled: 1}
	if !maps.Equal(got.ByStatus, wantStatus) {
		t.Errorf("ByStatus = %v, want %v", got.ByStatus, wantStatus)
	}
	wantHealth := map[HealthValue]int{OnTrack: 4, AtRisk: 2, Overdue: 2, Complete: 2}
	if !maps.Equal(got.ByHealth, wantHealth) {
		t.Errorf("ByHealth = %v, want %v", got.ByHealth, wantHealth)
	}
}

func TestComputeStats_EmptyHasEveryKeyAtZero(t *testing.T) {
	got := ComputeStats(nil, date(t, "2027-01-10"))
	if len(got.ByStatus) != 3 || len(got.ByHealth) != 4 {
		t.Fatalf("keys: status=%v health=%v", got.ByStatus, got.ByHealth)
	}
	for k, v := range got.ByStatus {
		if v != 0 {
			t.Errorf("ByStatus[%v] = %d", k, v)
		}
	}
	for k, v := range got.ByHealth {
		if v != 0 {
			t.Errorf("ByHealth[%v] = %d", k, v)
		}
	}
}

func TestHasAgent(t *testing.T) {
	d := Transaction{Parties: []Party{
		{Role: Buyer, Name: "Alex", Email: "alex@example.com"},
		{Role: BuyerAgent, Name: "Riley", Email: "agent@brokerflow.example"},
		{Role: ListingAgent, Name: "Lee", Email: "lee@brokerflow.example"},
	}}
	cases := []struct {
		email string
		want  bool
	}{
		{"agent@brokerflow.example", true},
		{"  Agent@BrokerFlow.Example ", true}, // case-insensitive, trimmed
		{"lee@brokerflow.example", true},
		{"alex@example.com", false}, // a party, but not an agent
		{"someone@else.example", false},
		{"", false},
	}
	for _, c := range cases {
		if got := d.HasAgent(c.email); got != c.want {
			t.Errorf("HasAgent(%q) = %v, want %v", c.email, got, c.want)
		}
	}
	noEmail := Transaction{Parties: []Party{{Role: BuyerAgent, Name: "No Email"}}}
	if noEmail.HasAgent("") {
		t.Error("an agent without an email must not match an empty email")
	}
}
