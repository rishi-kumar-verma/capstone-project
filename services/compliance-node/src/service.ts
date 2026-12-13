// Implements the generated ComplianceService Thrift interface.
// Phase 1: health only. Business operations are added to contracts/thrift/compliance.thrift first, then regenerated.
import { healthStatus, type ReadyChecks } from "@brokerflow/observability";

export const SERVICE_NAME = "compliance-node";

export function createHandler(version: string, checks?: ReadyChecks) {
  return {
    health: () => healthStatus(SERVICE_NAME, version, checks),
  };
}
