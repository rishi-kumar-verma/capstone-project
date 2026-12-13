package domain

import "testing"

func validInput() NewTransactionInput {
	return NewTransactionInput{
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

func TestValidateNewTransaction_Valid(t *testing.T) {
	transaction, errs := ValidateNewTransaction(validInput())
	if len(errs) != 0 {
		t.Fatalf("unexpected errors: %v", errs)
	}
	if FormatDate(transaction.Accepted) != "2027-01-04" || FormatDate(transaction.Closing) != "2027-02-15" {
		t.Errorf("dates not parsed: %v %v", transaction.Accepted, transaction.Closing)
	}
	if transaction.PropertyAddress != "12 Harbour St, Springfield" {
		t.Errorf("address = %q", transaction.PropertyAddress)
	}
}

func TestValidateNewTransaction_Errors(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*NewTransactionInput)
		field  string
	}{
		{"blank address", func(in *NewTransactionInput) { in.PropertyAddress = "  " }, "propertyAddress"},
		{"blank office", func(in *NewTransactionInput) { in.Office = "" }, "office"},
		{"bad accepted date", func(in *NewTransactionInput) { in.AcceptedDate = "04/01/2027" }, "acceptedDate"},
		{"bad closing date", func(in *NewTransactionInput) { in.ClosingDate = "soon" }, "closingDate"},
		{"closing too early", func(in *NewTransactionInput) { in.ClosingDate = "2027-01-17" }, "closingDate"},
		{"no buyer", func(in *NewTransactionInput) { in.Parties = in.Parties[1:] }, "parties"},
		{"no seller", func(in *NewTransactionInput) { in.Parties = in.Parties[:1] }, "parties"},
		{"party without name", func(in *NewTransactionInput) { in.Parties[1].Name = "" }, "parties[1].name"},
		{"party bad email", func(in *NewTransactionInput) { in.Parties[0].Email = "not-an-email" }, "parties[0].email"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := validInput()
			tc.mutate(&in)
			_, errs := ValidateNewTransaction(in)
			if _, ok := fieldsOf(errs)[tc.field]; !ok {
				t.Errorf("expected error on %q, got %v", tc.field, errs)
			}
		})
	}
}

func TestValidateNewTransaction_ExactlyFourteenDaysIsAllowed(t *testing.T) {
	in := validInput()
	in.ClosingDate = "2027-01-18"
	if _, errs := ValidateNewTransaction(in); len(errs) != 0 {
		t.Errorf("14-day transaction rejected: %v", errs)
	}
}
