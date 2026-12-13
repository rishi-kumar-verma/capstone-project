package domain

import "testing"

func validInput() NewDealInput {
	return NewDealInput{
		PropertyAddress: "12 Harbour St, Springfield",
		Office:          "Downtown",
		AcceptedDate:    "2027-01-04",
		ClosingDate:     "2027-02-15",
		Parties: []Party{
			{Role: Buyer, Name: "Alex Buyer", Email: "alex@example.com"},
			{Role: Seller, Name: "Sam Seller"},
		},
	}
}

func fieldsOf(errs []FieldError) map[string]string {
	m := map[string]string{}
	for _, e := range errs {
		m[e.Field] = e.Message
	}
	return m
}

func TestValidateNewDeal_Valid(t *testing.T) {
	deal, errs := ValidateNewDeal(validInput())
	if len(errs) != 0 {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if FormatDate(deal.Accepted) != "2027-01-04" || FormatDate(deal.Closing) != "2027-02-15" {
		t.Errorf("dates not parsed: %v %v", deal.Accepted, deal.Closing)
	}
	if deal.PropertyAddress != "12 Harbour St, Springfield" {
		t.Errorf("address = %q", deal.PropertyAddress)
	}
}

func TestValidateNewDeal_Errors(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*NewDealInput)
		field  string
	}{
		{"blank address", func(in *NewDealInput) { in.PropertyAddress = "  " }, "propertyAddress"},
		{"blank office", func(in *NewDealInput) { in.Office = "" }, "office"},
		{"bad accepted date", func(in *NewDealInput) { in.AcceptedDate = "04/01/2027" }, "acceptedDate"},
		{"bad closing date", func(in *NewDealInput) { in.ClosingDate = "soon" }, "closingDate"},
		{"closing too early", func(in *NewDealInput) { in.ClosingDate = "2027-01-17" }, "closingDate"},
		{"no buyer", func(in *NewDealInput) { in.Parties = in.Parties[1:] }, "parties"},
		{"no seller", func(in *NewDealInput) { in.Parties = in.Parties[:1] }, "parties"},
		{"party without name", func(in *NewDealInput) { in.Parties[1].Name = "" }, "parties[1].name"},
		{"party bad email", func(in *NewDealInput) { in.Parties[0].Email = "not-an-email" }, "parties[0].email"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := validInput()
			tc.mutate(&in)
			_, errs := ValidateNewDeal(in)
			if _, ok := fieldsOf(errs)[tc.field]; !ok {
				t.Errorf("expected error on %q, got %v", tc.field, errs)
			}
		})
	}
}

func TestValidateNewDeal_ExactlyFourteenDaysIsAllowed(t *testing.T) {
	in := validInput()
	in.ClosingDate = "2027-01-18"
	if _, errs := ValidateNewDeal(in); len(errs) != 0 {
		t.Errorf("14-day deal rejected: %v", errs)
	}
}
