// Package handler implements the generated PropertyService Thrift interface.
// Phase 1: health only. Business operations are added to contracts/thrift/property.thrift first.
package handler

import (
	"context"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/property"
	"brokerflow/platform/observability"
)

type Handler struct {
	opts *observability.Options
}

var _ property.PropertyService = (*Handler)(nil)

func New(opts *observability.Options) *Handler { return &Handler{opts: opts} }

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}
