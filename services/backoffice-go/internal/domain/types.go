// Package domain holds backoffice-go's rules for onboarding agents and deciding their licenses. It has no I/O.
package domain

import (
	"strings"
	"time"
)

// AgentStatus and LicenseStatus hold the values stored in the agents and licenses tables.
type AgentStatus string

const (
	Onboarding AgentStatus = "onboarding"
	Active     AgentStatus = "active"
)

type LicenseStatus string

const (
	Pending  LicenseStatus = "pending"
	Verified LicenseStatus = "verified"
	Rejected LicenseStatus = "rejected"
)

type Office struct {
	ID     string
	Name   string
	Region string
}

// License is an agent's real-estate license. ExpiresOn is a calendar date at midnight UTC.
type License struct {
	State           string
	Number          string
	ExpiresOn       time.Time
	Status          LicenseStatus
	DecidedBy       string
	DecidedAt       *time.Time
	RejectionReason string
}

// Agent is an onboarded agent. Email is stored trimmed and lower-case: it links the agent to a sign-in.
type Agent struct {
	ID        string
	Name      string
	Email     string
	Office    Office
	Status    AgentStatus
	License   License
	CreatedAt time.Time
}

type FieldError struct {
	Field   string
	Message string
}

const dateLayout = "2006-01-02"

// ParseDate parses an ISO-8601 calendar date (YYYY-MM-DD) as midnight UTC.
func ParseDate(s string) (time.Time, error) {
	return time.Parse(dateLayout, strings.TrimSpace(s))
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
