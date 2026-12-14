// Package handler implements the generated BackofficeService Thrift interface.
// First pass: health only. Business operations are added to contracts/thrift/backoffice.thrift first.
package handler

import (
	"context"

	"brokerflow/contracts/gen/backoffice"
	"brokerflow/contracts/gen/common"
	"brokerflow/platform/observability"
)

type Handler struct {
	opts *observability.Options
}

var _ backoffice.BackofficeService = (*Handler)(nil)

func New(opts *observability.Options) *Handler { return &Handler{opts: opts} }

func (h *Handler) Health(ctx context.Context) (*common.HealthStatus, error) {
	return observability.Health(ctx, *h.opts), nil
}
