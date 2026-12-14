// Package domain holds the Transaction Service business rules: the milestone template,
// deadline/health rules (SRS FR-DL-06) and status transitions. It has no I/O.
package domain

import (
	"fmt"
	"time"
)

// Enum values match the Thrift enums in contracts/thrift/transaction.thrift.

// The enums are int16: they are stored as smallint codes.

type TransactionStatus int16

const (
	Active TransactionStatus = iota + 1
	Closed
	Cancelled
)

// Valid reports whether s is a known status.
func (s TransactionStatus) Valid() bool { return s >= Active && s <= Cancelled }

type PartyRole int16

const (
	Buyer PartyRole = iota + 1
	Seller
	BuyerAgent
	ListingAgent
	Lender
)

// Valid reports whether r is a known party role.
func (r PartyRole) Valid() bool { return r >= Buyer && r <= Lender }

type MilestoneType int16

const (
	EarnestMoney MilestoneType = iota + 1
	Inspection
	Appraisal
	Financing
	FinalWalkthrough
	Closing
)

var milestoneTypeNames = map[MilestoneType]string{
	EarnestMoney:     "earnest_money",
	Inspection:       "inspection",
	Appraisal:        "appraisal",
	Financing:        "financing",
	FinalWalkthrough: "final_walkthrough",
	Closing:          "closing",
}

func (t MilestoneType) String() string {
	if name, ok := milestoneTypeNames[t]; ok {
		return name
	}
	return fmt.Sprintf("milestone_type(%d)", int(t))
}

type MilestoneStatus int16

const (
	Pending MilestoneStatus = iota + 1
	Done
)

type HealthValue int

const (
	OnTrack HealthValue = iota + 1
	AtRisk
	Overdue
	Complete
)

type Party struct {
	Role         PartyRole
	Name         string
	Email        string
	Organization string
}

type Milestone struct {
	ID          string
	Type        MilestoneType
	Title       string
	Due         time.Time
	OwnerRole   string
	Status      MilestoneStatus
	DependsOn   []MilestoneType
	Evidence    string
	CompletedAt *time.Time
	CompletedBy string
}

type Transaction struct {
	ID              string
	PropertyAddress string
	Office          string
	CoordinatorID   string
	Accepted        time.Time
	Closing         time.Time
	Status          TransactionStatus
	Parties         []Party
	Milestones      []Milestone
	CreatedAt       time.Time
	// OfferID is the accepted offer in property-go this transaction was opened from; "" for the blank form's.
	OfferID string
}

type FieldError struct {
	Field   string
	Message string
}

type Summary struct {
	Total   int
	Done    int
	AtRisk  int
	Overdue int
}

const dateLayout = "2006-01-02"

// ParseDate parses an ISO-8601 calendar date (YYYY-MM-DD) as midnight UTC.
func ParseDate(s string) (time.Time, error) {
	return time.Parse(dateLayout, s)
}

// FormatDate formats a date as YYYY-MM-DD.
func FormatDate(t time.Time) string {
	return t.UTC().Format(dateLayout)
}

// DateOnly truncates a timestamp to its UTC calendar date.
func DateOnly(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}
