package handler

import (
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/deal"
	"brokerflow/deal-orchestrator/internal/domain"
)

func toNewDealInput(req *deal.CreateDealRequest) (domain.NewDealInput, error) {
	in := domain.NewDealInput{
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
			Role:         domain.PartyRole(p.Role),
			Name:         p.Name,
			Email:        deref(p.Email),
			Organization: deref(p.Organization),
		})
	}
	return in, nil
}

func toValidationError(errs []domain.FieldError) *common.ValidationError {
	out := &common.ValidationError{Message: "deal is invalid"}
	for _, e := range errs {
		out.Fields = append(out.Fields, &common.FieldError{Field: e.Field, Message: e.Message})
	}
	return out
}

func toThriftDeal(d domain.Deal, now time.Time) *deal.Deal {
	summary := domain.Summarize(d.Milestones, now)
	out := &deal.Deal{
		ID:              d.ID,
		PropertyAddress: d.PropertyAddress,
		Office:          d.Office,
		CoordinatorId:   d.CoordinatorID,
		AcceptedDate:    common.ISODate(domain.FormatDate(d.Accepted)),
		ClosingDate:     common.ISODate(domain.FormatDate(d.Closing)),
		Status:          deal.DealStatus(d.Status),
		Parties:         make([]*deal.Party, 0, len(d.Parties)),
		Milestones:      make([]*deal.Milestone, 0, len(d.Milestones)),
		Summary: &deal.DealSummary{
			Total: int32(summary.Total), Done: int32(summary.Done),
			AtRisk: int32(summary.AtRisk), Overdue: int32(summary.Overdue),
		},
		CreatedAt: d.CreatedAt.UTC().Format(time.RFC3339),
	}
	for _, p := range d.Parties {
		out.Parties = append(out.Parties, &deal.Party{
			Role: deal.PartyRole(p.Role), Name: p.Name, Email: ptr(p.Email), Organization: ptr(p.Organization),
		})
	}
	for _, m := range d.Milestones {
		tm := &deal.Milestone{
			ID:        m.ID,
			Type:      deal.MilestoneType(m.Type),
			Title:     m.Title,
			DueDate:   common.ISODate(domain.FormatDate(m.Due)),
			OwnerRole: m.OwnerRole,
			Status:    deal.MilestoneStatus(m.Status),
			Health:    deal.MilestoneHealth(domain.Health(m, d.Milestones, now)),
			DependsOn: make([]deal.MilestoneType, 0, len(m.DependsOn)),
			Evidence:  ptr(m.Evidence),
		}
		for _, dep := range m.DependsOn {
			tm.DependsOn = append(tm.DependsOn, deal.MilestoneType(dep))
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
