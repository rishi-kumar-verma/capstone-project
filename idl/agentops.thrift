// Agent & Office Operations (Go): agent onboarding, license tracking, office setup, operational reports.
// Owned records: Agent, License, Office.
// First pass exposes health only; business operations are added here first, then regenerated.

include "common.thrift"

namespace go agentops
namespace py brokerflow_contracts.agentops

service AgentOpsService extends common.HealthService {
}
