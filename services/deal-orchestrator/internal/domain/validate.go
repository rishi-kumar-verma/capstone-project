package domain

import (
	"fmt"
	"strings"
	"time"
)

// MinDealLengthDays is the minimum gap between accepted and closing dates.
const MinDealLengthDays = 14

const maxAddressLength = 200

// NewDealInput is the unvalidated create request.
type NewDealInput struct {
	PropertyAddress string
	Office          string
	AcceptedDate    string
	ClosingDate     string
	Parties         []Party
}

// NewDeal is a validated create request.
type NewDeal struct {
	PropertyAddress string
	Office          string
	Accepted        time.Time
	Closing         time.Time
	Parties         []Party
}

// ValidateNewDeal checks a create request and returns it parsed, or the list of field errors.
func ValidateNewDeal(in NewDealInput) (NewDeal, []FieldError) {
	var errs []FieldError
	add := func(field, msg string) { errs = append(errs, FieldError{Field: field, Message: msg}) }

	out := NewDeal{
		PropertyAddress: strings.TrimSpace(in.PropertyAddress),
		Office:          strings.TrimSpace(in.Office),
	}
	switch {
	case out.PropertyAddress == "":
		add("propertyAddress", "is required")
	case len(out.PropertyAddress) > maxAddressLength:
		add("propertyAddress", fmt.Sprintf("must be at most %d characters", maxAddressLength))
	}
	if out.Office == "" {
		add("office", "is required")
	}

	accepted, errA := ParseDate(in.AcceptedDate)
	if errA != nil {
		add("acceptedDate", "must be a date in YYYY-MM-DD format")
	}
	closing, errC := ParseDate(in.ClosingDate)
	if errC != nil {
		add("closingDate", "must be a date in YYYY-MM-DD format")
	}
	if errA == nil && errC == nil && closing.Before(accepted.AddDate(0, 0, MinDealLengthDays)) {
		add("closingDate", fmt.Sprintf("must be at least %d days after acceptedDate", MinDealLengthDays))
	}
	out.Accepted, out.Closing = accepted, closing

	var hasBuyer, hasSeller bool
	for i, p := range in.Parties {
		p.Name = strings.TrimSpace(p.Name)
		p.Email = strings.TrimSpace(p.Email)
		p.Organization = strings.TrimSpace(p.Organization)
		if p.Name == "" {
			add(fmt.Sprintf("parties[%d].name", i), "is required")
		}
		if p.Email != "" && !strings.Contains(p.Email, "@") {
			add(fmt.Sprintf("parties[%d].email", i), "must be an email address")
		}
		hasBuyer = hasBuyer || p.Role == Buyer
		hasSeller = hasSeller || p.Role == Seller
		out.Parties = append(out.Parties, p)
	}
	if !hasBuyer || !hasSeller {
		add("parties", "at least one buyer and one seller are required")
	}

	return out, errs
}
