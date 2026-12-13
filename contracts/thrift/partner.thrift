// Partner Coordination (Python): partner assignment, callback simulation, SLA monitoring, retry/idempotency handling.
// Owned records: PartnerTask, CallbackStatus.
// First pass exposes health only; business operations are added here first, then regenerated.

include "common.thrift"

namespace go partner
namespace py brokerflow_contracts.partner

service PartnerService extends common.HealthService {
}
