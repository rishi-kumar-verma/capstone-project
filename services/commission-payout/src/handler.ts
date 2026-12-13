// Implements the generated CommissionService Thrift interface.
// First pass: health only. Business operations are added to idl/commission.thrift first, then regenerated.
import { healthStatus, type ReadyCheck } from "@brokerflow/platform";

export const SERVICE_NAME = "commission-payout";

export function createHandler(version: string, ready?: ReadyCheck) {
  return {
    health: () => healthStatus(SERVICE_NAME, version, ready),
  };
}
