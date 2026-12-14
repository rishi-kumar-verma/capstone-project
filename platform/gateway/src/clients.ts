import {
  BackofficeService,
  CommissionService,
  common,
  compliance,
  ComplianceService,
  transaction,
  TransactionService,
  PartnerService,
  PropertyService,
} from "@brokerflow/contracts";
import { callThrift, type ServiceModule } from "@brokerflow/observability";
import type { GatewayConfig, ServiceName } from "./config.js";

type RequestContext = InstanceType<typeof common.RequestContext>;
type HealthStatus = InstanceType<typeof common.HealthStatus>;
type Transaction = InstanceType<typeof transaction.Transaction>;

/** The calls the gateway makes; tests replace them with fakes. */
export interface ServiceClients {
  transaction: {
    createTransaction(rc: RequestContext, req: InstanceType<typeof transaction.CreateTransactionRequest>): Promise<Transaction>;
    getTransaction(rc: RequestContext, transactionId: string): Promise<Transaction>;
    listTransactions(
      rc: RequestContext,
      filter: InstanceType<typeof transaction.TransactionFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof transaction.TransactionPage>>;
    completeMilestone(rc: RequestContext, req: InstanceType<typeof transaction.CompleteMilestoneRequest>): Promise<Transaction>;
    getStats(rc: RequestContext): Promise<InstanceType<typeof transaction.TransactionStats>>;
  };
  compliance: {
    recordAuditEvents(rc: RequestContext, events: InstanceType<typeof compliance.AuditEvent>[]): Promise<void>;
    listAuditEvents(
      rc: RequestContext,
      filter: InstanceType<typeof compliance.AuditFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof compliance.AuditPage>>;
  };
  health(service: ServiceName): Promise<HealthStatus>;
}

type HealthClient = { health(): Promise<HealthStatus> };

const MODULES: Record<ServiceName, ServiceModule<HealthClient>> = {
  "transaction-go": TransactionService as never,
  "compliance-node": ComplianceService as never,
  "partner-python": PartnerService as never,
  "commission-node": CommissionService as never,
  "backoffice-go": BackofficeService as never,
  "property-go": PropertyService as never,
};

type TransactionClient = InstanceType<typeof TransactionService.Client>;
type ComplianceClient = InstanceType<typeof ComplianceService.Client>;

export function createThriftClients(config: GatewayConfig): ServiceClients {
  const transactionUrl = config.serviceUrls["transaction-go"];
  const options = (rc: RequestContext) => ({
    timeoutMs: config.timeoutMs,
    requestId: rc.requestId,
    headers: rc.correlationId ? { "X-Correlation-Id": rc.correlationId } : undefined,
  });
  const onTransaction = <T>(rc: RequestContext, call: (c: TransactionClient) => Promise<T>) =>
    callThrift(TransactionService as ServiceModule<TransactionClient>, transactionUrl, call, options(rc));
  const complianceUrl = config.serviceUrls["compliance-node"];
  const onCompliance = <T>(rc: RequestContext, call: (c: ComplianceClient) => Promise<T>) =>
    callThrift(ComplianceService as ServiceModule<ComplianceClient>, complianceUrl, call, options(rc));

  return {
    transaction: {
      createTransaction: (rc, req) => onTransaction(rc, (c) => c.createTransaction(rc, req)),
      getTransaction: (rc, id) => onTransaction(rc, (c) => c.getTransaction(rc, id)),
      listTransactions: (rc, filter, page) => onTransaction(rc, (c) => c.listTransactions(rc, filter, page)),
      completeMilestone: (rc, req) => onTransaction(rc, (c) => c.completeMilestone(rc, req)),
      getStats: (rc) => onTransaction(rc, (c) => c.getStats(rc)),
    },
    compliance: {
      recordAuditEvents: (rc, events) => onCompliance(rc, (c) => c.recordAuditEvents(rc, events)),
      listAuditEvents: (rc, filter, page) => onCompliance(rc, (c) => c.listAuditEvents(rc, filter, page)),
    },
    health: (service) =>
      callThrift(MODULES[service], config.serviceUrls[service], (c) => c.health(), {
        timeoutMs: Math.min(config.timeoutMs, 2000),
      }),
  };
}
