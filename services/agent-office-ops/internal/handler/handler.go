// Package handler implements the generated AgentOpsService Thrift interface.
// First pass: health only. Business operations are added to idl/agentops.thrift first.
package handler

import (
	"context"

	"brokerflow/contracts/gen/agentops"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform"
)

type Handler struct {
	opts *platform.Options
}

var _ agentops.AgentOpsService = (*Handler)(nil)

func New(opts *platform.Options) *Handler { return &Handler{opts: opts} }

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return platform.Health(ctx, *h.opts), nil
}
