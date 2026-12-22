import {
  backoffice,
  BackofficeService,
  commission,
  CommissionService,
  common,
  compliance,
  ComplianceService,
  partner,
  transaction,
  TransactionService,
  PartnerService,
  property,
  PropertyService,
} from "@brokerflow/contracts";
import { callThrift, type ServiceModule } from "@brokerflow/observability";
import type { GatewayConfig, ServiceName } from "./config.js";

type RequestContext = InstanceType<typeof common.RequestContext>;
type HealthStatus = InstanceType<typeof common.HealthStatus>;
type Transaction = InstanceType<typeof transaction.Transaction>;
type Agent = InstanceType<typeof backoffice.Agent>;
type BackofficeClient = InstanceType<typeof BackofficeService.Client>;
type ComplianceFile = InstanceType<typeof compliance.ComplianceFile>;
type Listing = InstanceType<typeof property.Listing>;
type PropertyClient = InstanceType<typeof PropertyService.Client>;
type PartnerTask = InstanceType<typeof partner.PartnerTask>;
type Commission = InstanceType<typeof commission.Commission>;
type CommissionClient = InstanceType<typeof CommissionService.Client>;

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
    createTransactionFromOffer(
      rc: RequestContext,
      req: InstanceType<typeof transaction.CreateFromOfferRequest>,
    ): Promise<InstanceType<typeof transaction.OpenedTransaction>>;
    /** offerId -> transactionId, for the offers that already have a transaction. */
    transactionsForOffers(rc: RequestContext, offerIds: string[]): Promise<Record<string, string>>;
    getClosingReadiness(rc: RequestContext, transactionId: string): Promise<InstanceType<typeof transaction.ClosingReadiness>>;
  };
  partner: {
    /** Not scoped: the caller reads the transaction under their own scope first. */
    listTasks(rc: RequestContext, transactionId: string): Promise<PartnerTask[]>;
    assignTask(rc: RequestContext, req: InstanceType<typeof partner.AssignTaskRequest>): Promise<PartnerTask>;
    updateTask(rc: RequestContext, req: InstanceType<typeof partner.UpdateTaskRequest>): Promise<PartnerTask>;
    listOpenTasks(
      rc: RequestContext,
      filter: InstanceType<typeof partner.TaskFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof partner.TaskPage>>;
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
  property: {
    registerProperty(rc: RequestContext, req: InstanceType<typeof property.RegisterPropertyRequest>): Promise<Listing>;
    listListings(
      rc: RequestContext,
      filter: InstanceType<typeof property.ListingFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof property.ListingPage>>;
    getListing(rc: RequestContext, listingId: string): Promise<Listing>;
    publishListing(rc: RequestContext, listingId: string): Promise<Listing>;
    recordOffer(rc: RequestContext, req: InstanceType<typeof property.RecordOfferRequest>): Promise<Listing>;
    acceptOffer(rc: RequestContext, offerId: string): Promise<Listing>;
    rejectOffer(rc: RequestContext, offerId: string, reason: string): Promise<Listing>;
    listAcceptedOffers(rc: RequestContext, page: InstanceType<typeof common.PageRequest>): Promise<InstanceType<typeof property.OfferPage>>;
    getOffer(rc: RequestContext, offerId: string): Promise<InstanceType<typeof property.OfferWithListing>>;
  };
  compliance: {
    recordAuditEvents(rc: RequestContext, events: InstanceType<typeof compliance.AuditEvent>[]): Promise<void>;
    listAuditEvents(
      rc: RequestContext,
      filter: InstanceType<typeof compliance.AuditFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof compliance.AuditPage>>;
    getComplianceFile(rc: RequestContext, transactionId: string): Promise<ComplianceFile>;
    getDocumentContent(rc: RequestContext, transactionId: string, documentId: string): Promise<InstanceType<typeof compliance.DocumentContent>>;
    uploadDocument(rc: RequestContext, req: InstanceType<typeof compliance.UploadDocumentRequest>): Promise<ComplianceFile>;
    generateChecklist(rc: RequestContext, transactionId: string): Promise<ComplianceFile>;
    sendForSignature(rc: RequestContext, transactionId: string, documentId: string): Promise<ComplianceFile>;
    recordSignature(rc: RequestContext, transactionId: string, signerId: string): Promise<ComplianceFile>;
    reviewDocument(rc: RequestContext, req: InstanceType<typeof compliance.ReviewDocumentRequest>): Promise<ComplianceFile>;
    approveFile(rc: RequestContext, transactionId: string): Promise<ComplianceFile>;
    listFiles(
      rc: RequestContext,
      filter: InstanceType<typeof compliance.FileFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof compliance.FilePage>>;
  };
  commission: {
    listPlans(rc: RequestContext): Promise<InstanceType<typeof commission.CommissionPlan>[]>;
    createPlan(rc: RequestContext, req: InstanceType<typeof commission.CreatePlanRequest>): Promise<InstanceType<typeof commission.CommissionPlan>>;
    getCommission(rc: RequestContext, transactionId: string): Promise<InstanceType<typeof commission.CommissionView>>;
    listCommissions(
      rc: RequestContext,
      filter: InstanceType<typeof commission.CommissionFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof commission.CommissionPage>>;
    calculate(rc: RequestContext, req: InstanceType<typeof commission.CalculateRequest>): Promise<Commission>;
    submit(rc: RequestContext, transactionId: string): Promise<Commission>;
    approve(rc: RequestContext, transactionId: string): Promise<Commission>;
    reject(rc: RequestContext, transactionId: string, reason: string): Promise<Commission>;
    generatePayouts(rc: RequestContext, transactionId: string): Promise<Commission>;
    markPaid(rc: RequestContext, transactionId: string, payoutId: string): Promise<Commission>;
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
type PartnerClient = InstanceType<typeof PartnerService.Client>;

export function createThriftClients(config: GatewayConfig): ServiceClients {
  const transactionUrl = config.serviceUrls["transaction-go"];
  const options = (rc: RequestContext, timeoutMs = config.timeoutMs) => ({
    timeoutMs,
    requestId: rc.requestId,
    headers: rc.correlationId ? { "X-Correlation-Id": rc.correlationId } : undefined,
  });
  const onTransaction = <T>(rc: RequestContext, call: (c: TransactionClient) => Promise<T>) =>
    callThrift(TransactionService as ServiceModule<TransactionClient>, transactionUrl, call, options(rc));
  const complianceUrl = config.serviceUrls["compliance-node"];
  const onCompliance = <T>(rc: RequestContext, call: (c: ComplianceClient) => Promise<T>, timeoutMs?: number) =>
    callThrift(ComplianceService as ServiceModule<ComplianceClient>, complianceUrl, call, options(rc, timeoutMs));
  const partnerUrl = config.serviceUrls["partner-python"];
  const onPartner = <T>(rc: RequestContext, call: (c: PartnerClient) => Promise<T>) =>
    callThrift(PartnerService as ServiceModule<PartnerClient>, partnerUrl, call, options(rc));
  const commissionUrl = config.serviceUrls["commission-node"];
  const onCommission = <T>(rc: RequestContext, call: (c: CommissionClient) => Promise<T>) =>
    callThrift(CommissionService as ServiceModule<CommissionClient>, commissionUrl, call, options(rc));
  const backofficeUrl = config.serviceUrls["backoffice-go"];
  const onBackoffice = <T>(rc: RequestContext, call: (c: BackofficeClient) => Promise<T>) =>
    callThrift(BackofficeService as ServiceModule<BackofficeClient>, backofficeUrl, call, options(rc));
  const propertyUrl = config.serviceUrls["property-go"];
  const onProperty = <T>(rc: RequestContext, call: (c: PropertyClient) => Promise<T>) =>
    callThrift(PropertyService as ServiceModule<PropertyClient>, propertyUrl, call, options(rc));

  return {
    transaction: {
      createTransaction: (rc, req) => onTransaction(rc, (c) => c.createTransaction(rc, req)),
      getTransaction: (rc, id) => onTransaction(rc, (c) => c.getTransaction(rc, id)),
      listTransactions: (rc, filter, page) => onTransaction(rc, (c) => c.listTransactions(rc, filter, page)),
      completeMilestone: (rc, req) => onTransaction(rc, (c) => c.completeMilestone(rc, req)),
      getStats: (rc) => onTransaction(rc, (c) => c.getStats(rc)),
      createTransactionFromOffer: (rc, req) => onTransaction(rc, (c) => c.createTransactionFromOffer(rc, req)),
      transactionsForOffers: (rc, ids) => onTransaction(rc, (c) => c.transactionsForOffers(rc, ids)),
      getClosingReadiness: (rc, id) => onTransaction(rc, (c) => c.getClosingReadiness(rc, id)),
    },
    partner: {
      listTasks: (rc, id) => onPartner(rc, (c) => c.listTasks(rc, id)),
      assignTask: (rc, req) => onPartner(rc, (c) => c.assignTask(rc, req)),
      updateTask: (rc, req) => onPartner(rc, (c) => c.updateTask(rc, req)),
      listOpenTasks: (rc, filter, page) => onPartner(rc, (c) => c.listOpenTasks(rc, filter, page)),
    },
    commission: {
      listPlans: (rc) => onCommission(rc, (c) => c.listPlans(rc)),
      createPlan: (rc, req) => onCommission(rc, (c) => c.createPlan(rc, req)),
      getCommission: (rc, id) => onCommission(rc, (c) => c.getCommission(rc, id)),
      listCommissions: (rc, filter, page) => onCommission(rc, (c) => c.listCommissions(rc, filter, page)),
      calculate: (rc, req) => onCommission(rc, (c) => c.calculate(rc, req)),
      submit: (rc, id) => onCommission(rc, (c) => c.submit(rc, id)),
      approve: (rc, id) => onCommission(rc, (c) => c.approve(rc, id)),
      reject: (rc, id, reason) => onCommission(rc, (c) => c.reject(rc, id, reason)),
      generatePayouts: (rc, id) => onCommission(rc, (c) => c.generatePayouts(rc, id)),
      markPaid: (rc, id, payoutId) => onCommission(rc, (c) => c.markPaid(rc, id, payoutId)),
    },
    compliance: {
      recordAuditEvents: (rc, events) => onCompliance(rc, (c) => c.recordAuditEvents(rc, events)),
      listAuditEvents: (rc, filter, page) => onCompliance(rc, (c) => c.listAuditEvents(rc, filter, page)),
      getComplianceFile: (rc, id) => onCompliance(rc, (c) => c.getComplianceFile(rc, id)),
      getDocumentContent: (rc, id, documentId) => onCompliance(rc, (c) => c.getDocumentContent(rc, id, documentId), config.fileTimeoutMs),
      uploadDocument: (rc, req) => onCompliance(rc, (c) => c.uploadDocument(rc, req), config.fileTimeoutMs),
      generateChecklist: (rc, id) => onCompliance(rc, (c) => c.generateChecklist(rc, id)),
      sendForSignature: (rc, id, documentId) => onCompliance(rc, (c) => c.sendForSignature(rc, id, documentId)),
      recordSignature: (rc, id, signerId) => onCompliance(rc, (c) => c.recordSignature(rc, id, signerId)),
      reviewDocument: (rc, req) => onCompliance(rc, (c) => c.reviewDocument(rc, req)),
      approveFile: (rc, id) => onCompliance(rc, (c) => c.approveFile(rc, id)),
      listFiles: (rc, filter, page) => onCompliance(rc, (c) => c.listFiles(rc, filter, page)),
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
    property: {
      registerProperty: (rc, req) => onProperty(rc, (c) => c.registerProperty(rc, req)),
      listListings: (rc, filter, page) => onProperty(rc, (c) => c.listListings(rc, filter, page)),
      getListing: (rc, id) => onProperty(rc, (c) => c.getListing(rc, id)),
      publishListing: (rc, id) => onProperty(rc, (c) => c.publishListing(rc, id)),
      recordOffer: (rc, req) => onProperty(rc, (c) => c.recordOffer(rc, req)),
      acceptOffer: (rc, id) => onProperty(rc, (c) => c.acceptOffer(rc, id)),
      rejectOffer: (rc, id, reason) => onProperty(rc, (c) => c.rejectOffer(rc, id, reason)),
      listAcceptedOffers: (rc, page) => onProperty(rc, (c) => c.listAcceptedOffers(rc, page)),
      getOffer: (rc, id) => onProperty(rc, (c) => c.getOffer(rc, id)),
    },
    health: (service) =>
      callThrift(MODULES[service], config.serviceUrls[service], (c) => c.health(), {
        timeoutMs: Math.min(config.timeoutMs, 2000),
      }),
  };
}
