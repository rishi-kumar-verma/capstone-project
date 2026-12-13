package domain

import "testing"

func TestHealth(t *testing.T) {
	today := date(t, "2027-01-10")
	cases := []struct {
		name string
		m    Milestone
		all  []Milestone
		want HealthValue
	}{
		{"done is complete even if late", milestone(t, Inspection, "2027-01-01", Done), nil, Complete},
		{"due yesterday is overdue", milestone(t, Inspection, "2027-01-09", Pending), nil, Overdue},
		{"due today is at risk", milestone(t, Inspection, "2027-01-10", Pending), nil, AtRisk},
		{"due in two days is at risk", milestone(t, Inspection, "2027-01-12", Pending), nil, AtRisk},
		{"due in three days is on track", milestone(t, Inspection, "2027-01-13", Pending), nil, OnTrack},
		{
			"overdue dependency puts it at risk",
			milestone(t, Financing, "2027-02-01", Pending, Appraisal),
			[]Milestone{milestone(t, Appraisal, "2027-01-08", Pending)},
			AtRisk,
		},
		{
			"completed dependency does not",
			milestone(t, Financing, "2027-02-01", Pending, Appraisal),
			[]Milestone{milestone(t, Appraisal, "2027-01-08", Done)},
			OnTrack,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := Health(tc.m, tc.all, today); got != tc.want {
				t.Errorf("Health = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestSummarize(t *testing.T) {
	today := date(t, "2027-01-10")
	all := []Milestone{
		milestone(t, EarnestMoney, "2027-01-07", Done),
		milestone(t, Inspection, "2027-01-09", Pending),
		milestone(t, Appraisal, "2027-01-11", Pending),
		milestone(t, Financing, "2027-02-01", Pending, Appraisal),
	}
	got := Summarize(all, today)
	want := Summary{Total: 4, Done: 1, AtRisk: 1, Overdue: 1}
	if got != want {
		t.Errorf("Summarize = %+v, want %+v", got, want)
	}
}
