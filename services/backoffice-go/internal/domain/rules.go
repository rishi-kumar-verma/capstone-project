package domain

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
)

var (
	// ErrNotPending: only a pending license can be verified or rejected.
	ErrNotPending = errors.New("license is not pending")
	// ErrNotRejected: only a rejected license can be corrected.
	ErrNotRejected = errors.New("license is not rejected")
)

const (
	maxNameLength   = 100
	maxEmailLength  = 200
	maxReasonLength = 500
)

var (
	statePattern  = regexp.MustCompile(`^[A-Z]{2}$`)
	numberPattern = regexp.MustCompile(`^[A-Za-z0-9-]{1,30}$`)
)

// LicenseInput is an unvalidated license.
type LicenseInput struct {
	State     string
	Number    string
	ExpiresOn string
}

// OnboardInput is an unvalidated onboarding request.
type OnboardInput struct {
	Name     string
	Email    string
	OfficeID string
	License  LicenseInput
}

// ValidateLicense checks a license as of today. Field names start with prefix ("" or "license.").
// The license it returns is Pending.
func ValidateLicense(in LicenseInput, today time.Time, prefix string) (License, []FieldError) {
	var errs []FieldError
	add := func(field, msg string) { errs = append(errs, FieldError{Field: prefix + field, Message: msg}) }

	l := License{State: strings.ToUpper(strings.TrimSpace(in.State)), Number: strings.TrimSpace(in.Number), Status: Pending}
	if !statePattern.MatchString(l.State) {
		add("state", "Use the two-letter state code, e.g. TX.")
	}
	if !numberPattern.MatchString(l.Number) {
		add("number", "Use up to 30 letters, digits and dashes.")
	}
	expires, err := ParseDate(in.ExpiresOn)
	switch {
	case err != nil:
		add("expiresOn", "Enter the expiry date as YYYY-MM-DD.")
	case !expires.After(DateOnly(today)):
		add("expiresOn", "The license must expire after today.")
	}
	l.ExpiresOn = expires
	return l, errs
}

// ValidateOnboarding checks an onboarding request. It returns the agent to create, Onboarding with a Pending
// license (the caller sets ID and CreatedAt), or the field errors.
func ValidateOnboarding(in OnboardInput, offices []Office, today time.Time) (Agent, []FieldError) {
	var errs []FieldError
	add := func(field, msg string) { errs = append(errs, FieldError{Field: field, Message: msg}) }

	a := Agent{Name: strings.TrimSpace(in.Name), Email: strings.ToLower(strings.TrimSpace(in.Email)), Status: Onboarding}
	switch {
	case a.Name == "":
		add("name", "Enter the agent's name.")
	case len(a.Name) > maxNameLength:
		add("name", fmt.Sprintf("Use at most %d characters.", maxNameLength))
	}
	if !validEmail(a.Email) {
		add("email", "Enter a valid email address.")
	}
	office, ok := findOffice(offices, in.OfficeID)
	if !ok {
		add("officeId", "Choose one of the offices.")
	}
	a.Office = office

	license, licenseErrs := ValidateLicense(in.License, today, "license.")
	a.License = license
	return a, append(errs, licenseErrs...)
}

// ValidateReason checks the reason for rejecting a license.
func ValidateReason(reason string) (string, []FieldError) {
	r := strings.TrimSpace(reason)
	switch {
	case r == "":
		return r, []FieldError{{Field: "reason", Message: "Give a reason."}}
	case len(r) > maxReasonLength:
		return r, []FieldError{{Field: "reason", Message: fmt.Sprintf("Use at most %d characters.", maxReasonLength)}}
	}
	return r, nil
}

// Verify accepts a pending license; the agent becomes Active.
func Verify(a *Agent, by string, now time.Time) error {
	if a.License.Status != Pending {
		return ErrNotPending
	}
	at := now.UTC()
	a.License.Status, a.License.DecidedBy, a.License.DecidedAt, a.License.RejectionReason = Verified, by, &at, ""
	a.Status = Active
	return nil
}

// Reject refuses a pending license with a validated reason; the agent stays Onboarding.
func Reject(a *Agent, by, reason string, now time.Time) error {
	if a.License.Status != Pending {
		return ErrNotPending
	}
	at := now.UTC()
	a.License.Status, a.License.DecidedBy, a.License.DecidedAt, a.License.RejectionReason = Rejected, by, &at, reason
	return nil
}

// Correct replaces a rejected license with a validated one, pending a new decision.
func Correct(a *Agent, l License) error {
	if a.License.Status != Rejected {
		return ErrNotRejected
	}
	a.License = License{State: l.State, Number: l.Number, ExpiresOn: l.ExpiresOn, Status: Pending}
	return nil
}

// MayList reports whether the agent's listings can be published today: Active, with a verified license
// that expires today or later.
func MayList(a Agent, today time.Time) bool {
	return a.Status == Active && a.License.Status == Verified && !a.License.ExpiresOn.Before(DateOnly(today))
}

func validEmail(s string) bool {
	at := strings.Index(s, "@")
	return len(s) <= maxEmailLength && at > 0 && at < len(s)-1 && !strings.ContainsAny(s, " \t\r\n")
}

func findOffice(offices []Office, id string) (Office, bool) {
	for _, o := range offices {
		if o.ID == id {
			return o, true
		}
	}
	return Office{}, false
}
