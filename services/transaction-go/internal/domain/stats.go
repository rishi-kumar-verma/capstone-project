package domain

import (
	"strings"
	"time"
)

// Stats are the dashboard counts for a set of transactions.
type Stats struct {
	// ByStatus counts transactions by status.
	ByStatus map[TransactionStatus]int
	// ByHealth counts the milestones of ACTIVE transactions by their health as of today.
	ByHealth map[HealthValue]int
}

// ComputeStats counts transactions by status and, for ACTIVE transactions only, milestones by health.
// Every status and health value is present, with zero when nothing matches.
func ComputeStats(transactions []Transaction, today time.Time) Stats {
	s := Stats{
		ByStatus: map[TransactionStatus]int{Active: 0, Closed: 0, Cancelled: 0},
		ByHealth: map[HealthValue]int{OnTrack: 0, AtRisk: 0, Overdue: 0, Complete: 0},
	}
	for _, d := range transactions {
		s.ByStatus[d.Status]++
		if d.Status != Active {
			continue
		}
		for _, m := range d.Milestones {
			s.ByHealth[Health(m, d.Milestones, today)]++
		}
	}
	return s
}

// HasAgent reports whether email belongs to the transaction's buyer's agent or listing agent.
// This is the "own" resource scope for agents. Matching ignores case and surrounding spaces.
func (d Transaction) HasAgent(email string) bool {
	email = strings.TrimSpace(email)
	if email == "" {
		return false
	}
	for _, p := range d.Parties {
		if (p.Role == BuyerAgent || p.Role == ListingAgent) && strings.EqualFold(strings.TrimSpace(p.Email), email) {
			return true
		}
	}
	return false
}
