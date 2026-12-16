// Implements the generated ComplianceService Thrift interface. Business operations are added to
// contracts/thrift/compliance.thrift first, then regenerated.
import { common, compliance } from "@brokerflow/contracts";
import { healthStatus, type ReadyChecks } from "@brokerflow/observability";
import { toValidationError, validateEvents, validateQuery, type AuditEvent, type AuditFilter } from "./audit.js";
import type { documentHandlers } from "./documents-handler.js";

export const SERVICE_NAME = "compliance-node";

/** Where audit events are kept: AuditStore in Postgres, a fake in tests. */
export interface AuditRepository {
  record(events: AuditEvent[]): Promise<void>;
  list(filter: AuditFilter, page: number, pageSize: number): Promise<{ items: AuditEvent[]; total: number }>;
}

type PageRequest = InstanceType<typeof common.PageRequest>;

export function createHandler(
  version: string,
  checks: ReadyChecks | undefined,
  audit: AuditRepository,
  documents: ReturnType<typeof documentHandlers>,
) {
  return {
    ...documents,

    health: () => healthStatus(SERVICE_NAME, version, checks),

    async recordAuditEvents(_rc: unknown, events: AuditEvent[] | null): Promise<void> {
      const batch = events ?? [];
      const errors = validateEvents(batch);
      if (errors.length > 0) throw toValidationError(errors);
      if (batch.length > 0) await audit.record(batch);
    },

    async listAuditEvents(_rc: unknown, filter: AuditFilter | null, page: PageRequest | null) {
      const query = filter ?? new compliance.AuditFilter();
      const pageNo = page?.page ?? 1;
      const pageSize = page?.pageSize ?? 20;
      const errors = validateQuery(query, pageNo, pageSize);
      if (errors.length > 0) throw toValidationError(errors);
      const { items, total } = await audit.list(query, pageNo, pageSize);
      return new compliance.AuditPage({ items, page: new common.PageInfo({ page: pageNo, pageSize, total }) });
    },
  };
}
