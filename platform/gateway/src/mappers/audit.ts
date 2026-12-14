import { compliance } from "@brokerflow/contracts";
import type { AuditOutcome, AuditRecord } from "../audit.js";

export const OUTCOME_TO_THRIFT: Record<AuditOutcome, number> = {
  success: compliance.AuditOutcome.SUCCESS,
  denied: compliance.AuditOutcome.DENIED,
  failure: compliance.AuditOutcome.FAILURE,
};

export function toThriftAuditEvent(record: AuditRecord): InstanceType<typeof compliance.AuditEvent> {
  return new compliance.AuditEvent({ ...record, outcome: OUTCOME_TO_THRIFT[record.outcome] });
}
