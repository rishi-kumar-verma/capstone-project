package handler

import (
	"context"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

// Agents finds listing agents in backoffice-go. It answers the agent, common.NotFound, or
// common.Unavailable when backoffice-go does not answer (ADR-010).
type Agents interface {
	FindByEmail(ctx context.Context, rc *common.RequestContext, email string) (*backoffice.Agent, error)
}

// BackofficeAgents calls backoffice-go over Thrift, forwarding the caller's RequestContext.
type BackofficeAgents struct {
	Caller *observability.ThriftCaller
}

func (b BackofficeAgents) FindByEmail(ctx context.Context, rc *common.RequestContext, email string) (*backoffice.Agent, error) {
	trans, err := b.Caller.Transport(ctx)
	if err != nil {
		return nil, observability.DependencyError("backoffice-go", err)
	}
	defer func() { _ = trans.Close() }()
	agent, err := backoffice.NewBackofficeServiceClientFactory(trans, observability.BinaryProtocol).FindAgentByEmail(ctx, rc, email)
	if err != nil {
		return nil, observability.DependencyError("backoffice-go", err)
	}
	return agent, nil
}
