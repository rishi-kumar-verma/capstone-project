// Implements the generated CommissionService Thrift interface.
// Health answers; the commission calls are stubs until the service is written.
import { healthStatus, type ReadyCheck } from "@brokerflow/observability";

export const SERVICE_NAME = "commission-node";

const notImplemented = () => {
  throw new Error("not implemented");
};

export function createHandler(version: string, ready?: ReadyCheck) {
  return {
    health: () => healthStatus(SERVICE_NAME, version, ready),
    listPlans: notImplemented,
    createPlan: notImplemented,
    getCommission: notImplemented,
    listCommissions: notImplemented,
    calculate: notImplemented,
    submit: notImplemented,
    approve: notImplemented,
    reject: notImplemented,
    generatePayouts: notImplemented,
    markPaid: notImplemented,
  };
}
