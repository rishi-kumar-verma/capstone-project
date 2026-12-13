// Commission & Payout (Node.js): commission plans, split/cap/deduction engine, approvals, payout instruction mock.
// Owned records: CommissionPlan, Calculation, Payout.
// First pass exposes health only; business operations are added here first, then regenerated.

include "common.thrift"

namespace go commission
namespace py brokerflow_contracts.commission

service CommissionService extends common.HealthService {
}
