package domain

import (
	"errors"
	"strings"
	"testing"
	"time"
)

// A fixed "today": licenses must expire after it.
var today = time.Date(2027, 1, 6, 12, 0, 0, 0, time.UTC)

func offices() []Office {
	return []Office{{ID: "o-1", Name: "Downtown", Region: "Central"}, {ID: "o-2", Name: "Uptown", Region: "North"}}
}

func validInput() OnboardInput {
	return OnboardInput{
		Name: "  Riley Agent ", Email: " Agent@BrokerFlow.example ", OfficeID: "o-1",
		License: LicenseInput{State: "tx", Number: " TX-0612345 ", ExpiresOn: "2028-06-30"},
	}
}

func TestValidateOnboarding(t *testing.T) {
	a, errs := ValidateOnboarding(validInput(), offices(), today)
	if len(errs) > 0 {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if a.Name != "Riley Agent" || a.Email != "agent@brokerflow.example" || a.Office.Name != "Downtown" || a.Status != Onboarding {
		t.Errorf("agent = %+v", a)
	}
	l := a.License
	if l.State != "TX" || l.Number != "TX-0612345" || FormatDate(l.ExpiresOn) != "2028-06-30" || l.Status != Pending {
		t.Errorf("license = %+v", l)
	}
}

func TestValidateOnboarding_Errors(t *testing.T) {
	cases := map[string]struct {
		change         func(*OnboardInput)
		field, message string
	}{
		"blank name":         {func(in *OnboardInput) { in.Name = " " }, "name", "Enter the agent's name."},
		"long name":          {func(in *OnboardInput) { in.Name = strings.Repeat("a", 101) }, "name", "Use at most 100 characters."},
		"email without @":    {func(in *OnboardInput) { in.Email = "riley" }, "email", "Enter a valid email address."},
		"email ending in @":  {func(in *OnboardInput) { in.Email = "riley@" }, "email", "Enter a valid email address."},
		"email with a space": {func(in *OnboardInput) { in.Email = "ri ley@x.example" }, "email", "Enter a valid email address."},
		"unknown office":     {func(in *OnboardInput) { in.OfficeID = "o-9" }, "officeId", "Choose one of the offices."},
		"long state":         {func(in *OnboardInput) { in.License.State = "Texas" }, "license.state", "Use the two-letter state code, e.g. TX."},
		"number with space":  {func(in *OnboardInput) { in.License.Number = "TX 06" }, "license.number", "Use up to 30 letters, digits and dashes."},
		"expiry not a date":  {func(in *OnboardInput) { in.License.ExpiresOn = "30/06/2028" }, "license.expiresOn", "Enter the expiry date as YYYY-MM-DD."},
		"expires today":      {func(in *OnboardInput) { in.License.ExpiresOn = "2027-01-06" }, "license.expiresOn", "The license must expire after today."},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			in := validInput()
			c.change(&in)
			_, errs := ValidateOnboarding(in, offices(), today)
			if len(errs) != 1 || errs[0] != (FieldError{Field: c.field, Message: c.message}) {
				t.Errorf("errors = %v, want %s: %s", errs, c.field, c.message)
			}
		})
	}
}

func TestValidateLicense_UsesThePrefix(t *testing.T) {
	_, errs := ValidateLicense(LicenseInput{State: "T", Number: "", ExpiresOn: ""}, today, "")
	fields := []string{}
	for _, e := range errs {
		fields = append(fields, e.Field)
	}
	if strings.Join(fields, ",") != "state,number,expiresOn" {
		t.Errorf("fields = %v", fields)
	}
}

func TestValidateReason(t *testing.T) {
	if r, errs := ValidateReason("  License number does not match  "); len(errs) > 0 || r != "License number does not match" {
		t.Errorf("reason = %q, errors = %v", r, errs)
	}
	if _, errs := ValidateReason(" "); len(errs) != 1 || errs[0].Field != "reason" || errs[0].Message != "Give a reason." {
		t.Errorf("blank reason: %v", errs)
	}
	if _, errs := ValidateReason(strings.Repeat("x", 501)); len(errs) != 1 || errs[0].Message != "Use at most 500 characters." {
		t.Errorf("long reason: %v", errs)
	}
}

func onboarded() Agent {
	a, _ := ValidateOnboarding(validInput(), offices(), today)
	return a
}

func TestVerify(t *testing.T) {
	a := onboarded()
	if MayList(a, today) {
		t.Fatal("an onboarding agent may not list")
	}
	if err := Verify(&a, "u-broker", today); err != nil {
		t.Fatal(err)
	}
	if a.Status != Active || a.License.Status != Verified || a.License.DecidedBy != "u-broker" || a.License.DecidedAt == nil {
		t.Errorf("after verify: %+v", a)
	}
	if !MayList(a, today) {
		t.Error("a verified, unexpired agent may list")
	}
	if err := Verify(&a, "u-broker", today); !errors.Is(err, ErrNotPending) {
		t.Errorf("verifying twice: err = %v", err)
	}
}

func TestMayList_ExpiredLicense(t *testing.T) {
	a := onboarded()
	_ = Verify(&a, "u-broker", today)
	if !MayList(a, time.Date(2028, 6, 30, 23, 0, 0, 0, time.UTC)) {
		t.Error("a license is valid on its expiry day")
	}
	if MayList(a, time.Date(2028, 7, 1, 0, 0, 0, 0, time.UTC)) {
		t.Error("an expired license may not list")
	}
}

func TestRejectAndCorrect(t *testing.T) {
	a := onboarded()
	if err := Correct(&a, a.License); !errors.Is(err, ErrNotRejected) {
		t.Errorf("correcting a pending license: err = %v", err)
	}
	if err := Reject(&a, "u-broker", "Number does not match the state register", today); err != nil {
		t.Fatal(err)
	}
	if a.Status != Onboarding || a.License.Status != Rejected || a.License.RejectionReason != "Number does not match the state register" {
		t.Errorf("after reject: %+v", a)
	}
	if err := Reject(&a, "u-broker", "again", today); !errors.Is(err, ErrNotPending) {
		t.Errorf("rejecting twice: err = %v", err)
	}
	corrected, _ := ValidateLicense(LicenseInput{State: "TX", Number: "TX-0612346", ExpiresOn: "2028-06-30"}, today, "")
	if err := Correct(&a, corrected); err != nil {
		t.Fatal(err)
	}
	if a.License.Status != Pending || a.License.Number != "TX-0612346" || a.License.DecidedAt != nil || a.License.RejectionReason != "" {
		t.Errorf("after correct: %+v", a.License)
	}
}

func TestDates(t *testing.T) {
	if _, err := ParseDate("2027-02-30"); err == nil {
		t.Error("February 30 parsed")
	}
	if got := DateOnly(time.Date(2027, 1, 6, 23, 59, 0, 0, time.FixedZone("x", -5*3600))); FormatDate(got) != "2027-01-07" {
		t.Errorf("DateOnly uses UTC: %s", FormatDate(got))
	}
}
