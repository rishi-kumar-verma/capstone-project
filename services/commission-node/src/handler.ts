// Implements the generated CommissionService Thrift interface.
// First pass: health only. Business operations are added to contracts/thrift/commission.thrift first, then regenerated.
import { healthStatus, type ReadyCheck } from "@brokerflow/observability";

export const SERVICE_NAME = "commission-node";

export function createHandler(version: string, ready?: ReadyCheck) {
  return {
    health: () => healthStatus(SERVICE_NAME, version, ready),
  };
}
