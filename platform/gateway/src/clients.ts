import {
  backoffice,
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
type Agent = InstanceType<typeof backoffice.Agent>;
type BackofficeClient = InstanceType<typeof BackofficeService.Client>;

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
  backoffice: {
    listOffices(rc: RequestContext): Promise<InstanceType<typeof backoffice.Office>[]>;
    onboardAgent(rc: RequestContext, req: InstanceType<typeof backoffice.OnboardAgentRequest>): Promise<Agent>;
    listAgents(
      rc: RequestContext,
      filter: InstanceType<typeof backoffice.AgentFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof backoffice.AgentPage>>;
    getAgent(rc: RequestContext, agentId: string): Promise<Agent>;
    findAgentByEmail(rc: RequestContext, email: string): Promise<Agent>;
    verifyLicense(rc: RequestContext, agentId: string): Promise<Agent>;
    rejectLicense(rc: RequestContext, agentId: string, reason: string): Promise<Agent>;
    updateLicense(rc: RequestContext, agentId: string, license: InstanceType<typeof backoffice.LicenseInput>): Promise<Agent>;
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
  const backofficeUrl = config.serviceUrls["backoffice-go"];
  const onBackoffice = <T>(rc: RequestContext, call: (c: BackofficeClient) => Promise<T>) =>
    callThrift(BackofficeService as ServiceModule<BackofficeClient>, backofficeUrl, call, options(rc));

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
    backoffice: {
      listOffices: (rc) => onBackoffice(rc, (c) => c.listOffices(rc)),
      onboardAgent: (rc, req) => onBackoffice(rc, (c) => c.onboardAgent(rc, req)),
      listAgents: (rc, filter, page) => onBackoffice(rc, (c) => c.listAgents(rc, filter, page)),
      getAgent: (rc, id) => onBackoffice(rc, (c) => c.getAgent(rc, id)),
      findAgentByEmail: (rc, email) => onBackoffice(rc, (c) => c.findAgentByEmail(rc, email)),
      verifyLicense: (rc, id) => onBackoffice(rc, (c) => c.verifyLicense(rc, id)),
      rejectLicense: (rc, id, reason) => onBackoffice(rc, (c) => c.rejectLicense(rc, id, reason)),
      updateLicense: (rc, id, license) => onBackoffice(rc, (c) => c.updateLicense(rc, id, license)),
    },
    health: (service) =>
      callThrift(MODULES[service], config.serviceUrls[service], (c) => c.health(), {
        timeoutMs: Math.min(config.timeoutMs, 2000),
      }),
  };
}
