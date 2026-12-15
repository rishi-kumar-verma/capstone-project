package handler

import (
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/transaction"
	"brokerflow/transaction-go/internal/domain"
)

func toNewTransactionInput(req *transaction.CreateTransactionRequest) (domain.NewTransactionInput, error) {
	in := domain.NewTransactionInput{
		PropertyAddress: req.PropertyAddress,
		Office:          req.Office,
		AcceptedDate:    string(req.AcceptedDate),
		ClosingDate:     string(req.ClosingDate),
	}
	for _, p := range req.Parties {
		if p == nil {
			continue
		}
		in.Parties = append(in.Parties, domain.Party{
			Role:         domain.PartyRole(enumCode(int64(p.Role))),
			Name:         p.Name,
			Email:        deref(p.Email),
			Organization: deref(p.Organization),
		})
	}
	return in, nil
}

func toValidationError(errs []domain.FieldError) *common.ValidationError {
	out := &common.ValidationError{Message: "transaction is invalid"}
	for _, e := range errs {
		out.Fields = append(out.Fields, &common.FieldError{Field: e.Field, Message: e.Message})
	}
	return out
}

func toThriftTransaction(d domain.Transaction, now time.Time) *transaction.Transaction {
	summary := domain.Summarize(d.Milestones, now)
	out := &transaction.Transaction{
		ID:              d.ID,
		PropertyAddress: d.PropertyAddress,
		Office:          d.Office,
		CoordinatorId:   d.CoordinatorID,
		AcceptedDate:    common.ISODate(domain.FormatDate(d.Accepted)),
		ClosingDate:     common.ISODate(domain.FormatDate(d.Closing)),
		Status:          transaction.TransactionStatus(d.Status),
		Parties:         make([]*transaction.Party, 0, len(d.Parties)),
		Milestones:      make([]*transaction.Milestone, 0, len(d.Milestones)),
		Summary: &transaction.TransactionSummary{
			Total: count32(summary.Total), Done: count32(summary.Done),
			AtRisk: count32(summary.AtRisk), Overdue: count32(summary.Overdue),
		},
		CreatedAt: d.CreatedAt.UTC().Format(time.RFC3339),
		OfferId:   ptr(d.OfferID),
	}
	for _, p := range d.Parties {
		out.Parties = append(out.Parties, &transaction.Party{
			Role: transaction.PartyRole(p.Role), Name: p.Name, Email: ptr(p.Email), Organization: ptr(p.Organization),
		})
	}
	for _, m := range d.Milestones {
		tm := &transaction.Milestone{
			ID:        m.ID,
			Type:      transaction.MilestoneType(m.Type),
			Title:     m.Title,
			DueDate:   common.ISODate(domain.FormatDate(m.Due)),
			OwnerRole: m.OwnerRole,
			Status:    transaction.MilestoneStatus(m.Status),
			Health:    transaction.MilestoneHealth(domain.Health(m, d.Milestones, now)),
			DependsOn: make([]transaction.MilestoneType, 0, len(m.DependsOn)),
			Evidence:  ptr(m.Evidence),
		}
		for _, dep := range m.DependsOn {
			tm.DependsOn = append(tm.DependsOn, transaction.MilestoneType(dep))
		}
		if m.CompletedAt != nil {
			tm.CompletedAt = ptr(m.CompletedAt.UTC().Format(time.RFC3339))
			tm.CompletedBy = ptr(m.CompletedBy)
		}
		out.Milestones = append(out.Milestones, tm)
	}
	return out
}

func ptr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
