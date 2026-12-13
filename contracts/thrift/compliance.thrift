// Compliance & Documents (Node.js): checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock.
// Owned records: Document, Checklist, Review, AuditEvent.
// First pass exposes health only; business operations are added here first, then regenerated.

include "common.thrift"

namespace go compliance
namespace py brokerflow_contracts.compliance

service ComplianceService extends common.HealthService {
}
