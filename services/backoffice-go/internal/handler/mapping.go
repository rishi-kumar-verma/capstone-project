package handler

import (
	"time"

	"brokerflow/backoffice-go/internal/domain"
	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
)

var agentStatuses = map[domain.AgentStatus]backoffice.AgentStatus{
	domain.Onboarding: backoffice.AgentStatus_ONBOARDING,
	domain.Active:     backoffice.AgentStatus_ACTIVE,
}

var licenseStatuses = map[domain.LicenseStatus]backoffice.LicenseStatus{
	domain.Pending:  backoffice.LicenseStatus_PENDING,
	domain.Verified: backoffice.LicenseStatus_VERIFIED,
	domain.Rejected: backoffice.LicenseStatus_REJECTED,
}

// agentStatusOf maps a filter's status; ok is false for a value this service does not know.
func agentStatusOf(s backoffice.AgentStatus) (domain.AgentStatus, bool) {
	for d, t := range agentStatuses {
		if t == s {
			return d, true
		}
	}
	return "", false
}

func toThriftOffice(o domain.Office) *backoffice.Office {
	return &backoffice.Office{ID: o.ID, Name: o.Name, Region: o.Region}
}

// toThriftAgent maps an agent; mayList is decided as of now.
func toThriftAgent(a domain.Agent, now time.Time) *backoffice.Agent {
	l := &backoffice.License{
		State:           a.License.State,
		Number:          a.License.Number,
		ExpiresOn:       common.ISODate(domain.FormatDate(a.License.ExpiresOn)),
		Status:          licenseStatuses[a.License.Status],
		DecidedBy:       ptr(a.License.DecidedBy),
		RejectionReason: ptr(a.License.RejectionReason),
	}
	if a.License.DecidedAt != nil {
		l.DecidedAt = ptr(a.License.DecidedAt.UTC().Format(time.RFC3339))
	}
	return &backoffice.Agent{
		ID:        a.ID,
		Name:      a.Name,
		Email:     a.Email,
		Office:    toThriftOffice(a.Office),
		Status:    agentStatuses[a.Status],
		License:   l,
		CreatedAt: a.CreatedAt.UTC().Format(time.RFC3339),
		MayList:   domain.MayList(a, now),
	}
}

func toLicenseInput(l *backoffice.LicenseInput) domain.LicenseInput {
	if l == nil {
		return domain.LicenseInput{}
	}
	return domain.LicenseInput{State: l.State, Number: l.Number, ExpiresOn: string(l.ExpiresOn)}
}

func toOnboardInput(req *backoffice.OnboardAgentRequest) domain.OnboardInput {
	return domain.OnboardInput{Name: req.Name, Email: req.Email, OfficeID: req.OfficeId, License: toLicenseInput(req.License)}
}

func toValidationError(message string, errs []domain.FieldError) *common.ValidationError {
	out := &common.ValidationError{Message: message}
	for _, e := range errs {
		out.Fields = append(out.Fields, &common.FieldError{Field: e.Field, Message: e.Message})
	}
	return out
}

func fieldError(field, message string) *common.ValidationError {
	return toValidationError("agent is invalid", []domain.FieldError{{Field: field, Message: message}})
}
