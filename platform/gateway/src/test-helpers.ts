import { jest } from "@jest/globals";
import { pino } from "pino";
import request from "supertest";
import { backoffice, commission, common, compliance, partner, property, transaction } from "@brokerflow/contracts";
import { AccessTokens, MemoryRefreshStore, type Role } from "@brokerflow/security";
import { createApp } from "./app.js";
import type { AuditRecord } from "./audit.js";
import { DEMO_USERS, type User } from "./auth/users.js";
import type { ServiceClients } from "./clients.js";
import { loadConfig } from "./config.js";

export const PASSWORD = "test-password-123";
const SECRET = "x".repeat(40);

export const config = loadConfig({
  JWT_SECRET: SECRET,
  DEMO_USER_PASSWORD: PASSWORD,
  EXPERIMENTS_JSON: JSON.stringify([{ name: "timeline-layout", variants: ["control", "compact"] }]),
});

export function userFor(role: Role): User {
  const user = DEMO_USERS.find((u) => u.role === role);
  if (!user) throw new Error(`no demo user for ${role}`);
  return user;
}

/** A create body every role may send: agents must name themselves as an agent party. */
export function createBodyFor(role: Role) {
  const parties: { role: string; name: string; email?: string }[] = [
    { role: "buyer", name: "Alex", email: "alex@example.com" },
    { role: "seller", name: "Sam" },
  ];
  if (role === "agent") parties.push({ role: "buyer_agent", name: "Riley Agent", email: userFor("agent").email });
  return { propertyAddress: "12 Harbour St", office: "Downtown", acceptedDate: "2027-01-04", closingDate: "2027-02-15", parties };
}

export function sampleTransaction(): InstanceType<typeof transaction.Transaction> {
  return new transaction.Transaction({
    id: "t-1",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status: transaction.TransactionStatus.ACTIVE,
    parties: [new transaction.Party({ role: transaction.PartyRole.BUYER, name: "Alex", email: "alex@example.com" })],
    milestones: [
      new transaction.Milestone({
        id: "m-1",
        type: transaction.MilestoneType.FINANCING,
        title: "Financing approval",
        dueDate: "2027-02-05",
        ownerRole: "coordinator",
        status: transaction.MilestoneStatus.PENDING,
        health: transaction.MilestoneHealth.AT_RISK,
        dependsOn: [transaction.MilestoneType.APPRAISAL],
      }),
    ],
    summary: new transaction.TransactionSummary({ total: 1, done: 0, atRisk: 1, overdue: 0 }),
    createdAt: "2027-01-04T10:00:00Z",
  });
}

export function sampleAuditEvent(over: Record<string, unknown> = {}): InstanceType<typeof compliance.AuditEvent> {
  return new compliance.AuditEvent({
    eventId: "e-1",
    occurredAt: "2027-01-05T09:30:00.000Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId: "t-1",
    outcome: compliance.AuditOutcome.SUCCESS,
    details: { milestoneId: "m-1", milestone: "Financing approval" },
    ...over,
  });
}

/** Bytes that start like a PDF. */
export const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");

/** A generated checklist: the purchase agreement is sent and half signed, the loan approval rejected, the rest missing. */
export function sampleComplianceFile(over: Record<string, unknown> = {}): InstanceType<typeof compliance.ComplianceFile> {
  const { ChecklistItemType: Item, ItemStatus, SignerRole } = compliance;
  const document = (id: string, more: Record<string, unknown>) =>
    new compliance.Document({
      id,
      version: 1,
      fileName: `${id}.pdf`,
      contentType: "application/pdf",
      sizeBytes: PDF.length,
      sha256: "abc",
      uploadedBy: "u-agent",
      uploadedAt: "2027-01-06T09:00:00.000Z",
      signers: [],
      ...more,
    } as never);
  const items = [Item.PURCHASE_AGREEMENT, Item.SELLER_DISCLOSURE, Item.INSPECTION_REPORT, Item.APPRAISAL_REPORT, Item.LOAN_APPROVAL, Item.CLOSING_DISCLOSURE].map(
    (type) => new compliance.ChecklistItem({ type, signedBy: [], status: ItemStatus.MISSING, versions: [] }),
  );
  items[0] = new compliance.ChecklistItem({
    type: Item.PURCHASE_AGREEMENT,
    signedBy: [SignerRole.BUYER, SignerRole.SELLER],
    status: ItemStatus.AWAITING_SIGNATURES,
    versions: [
      document("d-1", {
        sentForSignatureAt: "2027-01-06T10:00:00.000Z",
        signers: [
          new compliance.Signer({ id: "s-1", role: SignerRole.BUYER, name: "Alex Buyer", signedAt: "2027-01-07T10:00:00.000Z", recordedBy: "u-coordinator" }),
          new compliance.Signer({ id: "s-2", role: SignerRole.SELLER, name: "Sam Seller" }),
        ],
      }),
    ],
  });
  items[4] = new compliance.ChecklistItem({
    type: Item.LOAN_APPROVAL,
    signedBy: [],
    status: ItemStatus.REJECTED,
    versions: [
      document("d-2", {
        review: new compliance.Review({
          decision: compliance.ReviewDecision.REJECTED,
          reason: "Blurred",
          reviewerId: "u-compliance",
          decidedAt: "2027-01-07T11:00:00.000Z",
        }),
      }),
    ],
  });
  return new compliance.ComplianceFile({
    transactionId: "t-1",
    items,
    state: compliance.FileState.WAITING,
    generatedBy: "u-coordinator",
    generatedAt: "2027-01-06T08:00:00.000Z",
    ...over,
  });
}

/** A task for a partner, blocked after it was assigned. */
export function samplePartnerTask(over: Record<string, unknown> = {}): InstanceType<typeof partner.PartnerTask> {
  return new partner.PartnerTask({
    id: "p-1",
    transactionId: "t-1",
    address: "12 Harbour St",
    partnerType: partner.PartnerType.TITLE,
    title: "Title search and commitment",
    company: "Lone Star Title",
    slaHours: 240,
    dueAt: "2027-01-15T10:00:00Z",
    status: partner.TaskStatus.BLOCKED,
    health: partner.TaskHealth.DUE_SOON,
    createdAt: "2027-01-05T10:00:00Z",
    history: [
      new partner.StatusChange({ status: partner.TaskStatus.BLOCKED, note: "Waiting for the county", recordedBy: "u-coordinator", recordedAt: "2027-01-06T10:00:00Z" }),
      new partner.StatusChange({ status: partner.TaskStatus.ASSIGNED, recordedBy: "u-coordinator", recordedAt: "2027-01-05T10:00:00Z" }),
    ],
    ...over,
  } as never);
}

const money = (cents: number) => new common.Money({ amountMinor: cents as never, currency: "USD" });

export function samplePlan(over: Record<string, unknown> = {}): InstanceType<typeof commission.CommissionPlan> {
  return new commission.CommissionPlan({ id: "cp-1", name: "Standard 70/30", agentSplitBps: 7000, brokerageFee: money(39_500), referralBps: 2500, ...over } as never);
}

/** A draft commission on a $500,000 sale at 3%: gross $15,000. */
export function sampleCommission(over: Record<string, unknown> = {}): InstanceType<typeof commission.Commission> {
  return new commission.Commission({
    id: "c-1",
    transactionId: "t-1",
    propertyAddress: "12 Harbour St",
    agentId: "a-1",
    agentName: "Riley Agent",
    planId: "cp-1",
    planName: "Standard 70/30",
    breakdown: new commission.Breakdown({
      salePrice: money(50_000_000),
      rateBps: 300,
      gross: money(1_500_000),
      referralPayee: "Pat Referrer",
      referralBps: 2500,
      referral: money(375_000),
      agentSplitBps: 7000,
      agentShare: money(787_500),
      brokerageShare: money(337_500),
      brokerageFee: money(39_500),
      agentNet: money(748_000),
      brokerageTotal: money(377_000),
    } as never),
    status: commission.CommissionStatus.DRAFT,
    preparedBy: "u-finance",
    preparedAt: "2027-01-10T10:00:00Z",
    payouts: [
      new commission.Payout({
        id: "po-1",
        payeeType: commission.PayeeType.AGENT,
        payee: "Riley Agent",
        amount: money(748_000),
        status: commission.PayoutStatus.GENERATED,
        generatedAt: "2027-01-11T10:00:00Z",
      }),
    ],
    ...over,
  } as never);
}

export function sampleAgent(over: Record<string, unknown> = {}): InstanceType<typeof backoffice.Agent> {
  return new backoffice.Agent({
    id: "a-1",
    name: "Riley Agent",
    email: "agent@brokerflow.example",
    office: new backoffice.Office({ id: "o-1", name: "Downtown", region: "Central" }),
    status: backoffice.AgentStatus.ONBOARDING,
    license: new backoffice.License({ state: "TX", number: "TX-0612345", expiresOn: "2028-06-30", status: backoffice.LicenseStatus.PENDING }),
    createdAt: "2027-01-05T09:00:00Z",
    mayList: false,
    ...over,
  });
}

/** A valid POST /agents body. */
export function onboardBody() {
  return {
    name: "Riley Agent",
    email: "agent@brokerflow.example",
    officeId: "o-1",
    license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" },
  };
}

/** Cents as a Thrift Money; writeI64 accepts a plain number. */
const usdCents = (cents: number) => new common.Money({ amountMinor: cents as never, currency: "USD" });

export function sampleOffer(over: Record<string, unknown> = {}): InstanceType<typeof property.Offer> {
  return new property.Offer({
    id: "o-1",
    listingId: "l-1",
    buyer: new property.Party({ name: "Alex Buyer", email: "alex@example.com" }),
    amount: usdCents(50_000_000),
    status: property.OfferStatus.RECEIVED,
    receivedAt: "2027-01-05T11:00:00Z",
    ...over,
  } as never);
}

export function sampleListing(over: Record<string, unknown> = {}): InstanceType<typeof property.Listing> {
  return new property.Listing({
    id: "l-1",
    property: new property.Property({
      id: "p-1",
      address: "12 Harbour St",
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      type: property.PropertyType.SINGLE_FAMILY,
      bedrooms: 3,
      bathrooms: 2.5,
    } as never),
    agent: new property.ListingAgent({ agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" }),
    seller: new property.Party({ name: "Sam Seller" } as never),
    listPrice: usdCents(51_200_000),
    status: property.ListingStatus.ACTIVE,
    offerCount: 1,
    createdAt: "2027-01-05T09:00:00Z",
    publishedAt: "2027-01-05T10:00:00Z",
    offers: [sampleOffer()],
    ...over,
  } as never);
}

/** An accepted offer and its listing, under contract. */
export function sampleOfferWithListing(offerOver: Record<string, unknown> = {}): InstanceType<typeof property.OfferWithListing> {
  return new property.OfferWithListing({
    offer: sampleOffer({ status: property.OfferStatus.ACCEPTED, decidedAt: "2027-01-05T15:00:00Z", ...offerOver }),
    listing: sampleListing({ status: property.ListingStatus.UNDER_CONTRACT, offers: [] }),
  });
}

/** A valid POST /listings body; the listing agent is the demo agent, so the agent role may send it too. */
export function registerBody() {
  return {
    address: "12 Harbour St",
    city: "Austin",
    state: "TX",
    postalCode: "78701",
    type: "single_family",
    bedrooms: 3,
    bathrooms: 2.5,
    sellerName: "Sam Seller",
    listPrice: 512000,
    agentEmail: "agent@brokerflow.example",
  };
}

export type FakeClients = {
  transaction: jest.Mocked<ServiceClients["transaction"]>;
  compliance: jest.Mocked<ServiceClients["compliance"]>;
  backoffice: jest.Mocked<ServiceClients["backoffice"]>;
  property: jest.Mocked<ServiceClients["property"]>;
  partner: jest.Mocked<ServiceClients["partner"]>;
  commission: jest.Mocked<ServiceClients["commission"]>;
  health: jest.MockedFunction<ServiceClients["health"]>;
};

export function fakeClients(): FakeClients {
  const T = transaction.TransactionStatus;
  const H = transaction.MilestoneHealth;
  return {
    transaction: {
      createTransaction: jest.fn(async () => sampleTransaction()),
      getTransaction: jest.fn(async () => sampleTransaction()),
      listTransactions: jest.fn(
        async () => new transaction.TransactionPage({ items: [sampleTransaction()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      completeMilestone: jest.fn(async () => sampleTransaction()),
      createTransactionFromOffer: jest.fn(async () => new transaction.OpenedTransaction({ transaction: sampleTransaction(), created: true })),
      transactionsForOffers: jest.fn(async () => ({})),
      getClosingReadiness: jest.fn(
        async () =>
          new transaction.ClosingReadiness({
            ready: false,
            openMilestones: ["Final walkthrough"],
            documentsApproved: true,
            openTasks: ["Title search and commitment (Lone Star Title)"],
            totalTasks: 2,
          }),
      ),
      getStats: jest.fn(
        async () =>
          new transaction.TransactionStats({
            byStatus: { [T.ACTIVE]: 2, [T.CLOSED]: 1, [T.CANCELLED]: 0 },
            milestonesByHealth: { [H.ON_TRACK]: 10, [H.AT_RISK]: 2, [H.OVERDUE]: 0, [H.COMPLETE]: 0 },
          }),
      ),
    },
    compliance: {
      recordAuditEvents: jest.fn(async () => undefined),
      listAuditEvents: jest.fn(
        async () => new compliance.AuditPage({ items: [sampleAuditEvent()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      getComplianceFile: jest.fn(async () => sampleComplianceFile()),
      getDocumentContent: jest.fn(
        async () => new compliance.DocumentContent({ fileName: "Überweisung 🏠.pdf", contentType: "application/pdf", content: PDF }),
      ),
      uploadDocument: jest.fn(async () => sampleComplianceFile()),
      generateChecklist: jest.fn(async () => sampleComplianceFile()),
      sendForSignature: jest.fn(async () => sampleComplianceFile()),
      recordSignature: jest.fn(async () => sampleComplianceFile()),
      reviewDocument: jest.fn(async () => sampleComplianceFile()),
      approveFile: jest.fn(async () => sampleComplianceFile()),
      listFiles: jest.fn(
        async () =>
          new compliance.FilePage({
            items: [
              new compliance.FileSummary({
                transactionId: "t-1",
                address: "12 Harbour St",
                closingDate: "2027-02-15",
                state: compliance.FileState.NEEDS_REVIEW,
                readyItems: 2,
                acceptedItems: 3,
                totalItems: 6,
              }),
            ],
            page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }),
          }),
      ),
    },
    backoffice: {
      listOffices: jest.fn(async () => [
        new backoffice.Office({ id: "o-1", name: "Downtown", region: "Central" }),
        new backoffice.Office({ id: "o-2", name: "Uptown", region: "North" }),
      ]),
      onboardAgent: jest.fn(async () => sampleAgent()),
      listAgents: jest.fn(
        async () => new backoffice.AgentPage({ items: [sampleAgent()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      getAgent: jest.fn(async () => sampleAgent()),
      findAgentByEmail: jest.fn(async () => sampleAgent()),
      verifyLicense: jest.fn(async () => sampleAgent({ status: backoffice.AgentStatus.ACTIVE, mayList: true })),
      rejectLicense: jest.fn(async () => sampleAgent()),
      updateLicense: jest.fn(async () => sampleAgent()),
    },
    property: {
      registerProperty: jest.fn(async () => sampleListing({ status: property.ListingStatus.DRAFT, offerCount: 0, offers: [], publishedAt: null })),
      listListings: jest.fn(
        async () => new property.ListingPage({ items: [sampleListing({ offers: [] })], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      getListing: jest.fn(async () => sampleListing()),
      publishListing: jest.fn(async () => sampleListing()),
      recordOffer: jest.fn(async () => sampleListing()),
      acceptOffer: jest.fn(async () => sampleListing({ status: property.ListingStatus.UNDER_CONTRACT })),
      rejectOffer: jest.fn(async () => sampleListing()),
      listAcceptedOffers: jest.fn(
        async () => new property.OfferPage({ items: [sampleOfferWithListing()], page: new common.PageInfo({ page: 1, pageSize: 100, total: 1 }) }),
      ),
      getOffer: jest.fn(async () => sampleOfferWithListing()),
    },
    partner: {
      listTasks: jest.fn(async () => [samplePartnerTask()]),
      assignTask: jest.fn(async () => samplePartnerTask({ status: partner.TaskStatus.ASSIGNED, health: partner.TaskHealth.ON_TRACK })),
      updateTask: jest.fn(async () => samplePartnerTask()),
      listOpenTasks: jest.fn(
        async () => new partner.TaskPage({ items: [samplePartnerTask()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
    },
    commission: {
      listPlans: jest.fn(async () => [samplePlan()]),
      createPlan: jest.fn(async () => samplePlan({ id: "cp-2", name: "Team 60/40" })),
      getCommission: jest.fn(async () => new commission.CommissionView({ commission: sampleCommission() })),
      listCommissions: jest.fn(
        async () => new commission.CommissionPage({ items: [sampleCommission()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      calculate: jest.fn(async () => sampleCommission()),
      submit: jest.fn(async () => sampleCommission({ status: commission.CommissionStatus.SUBMITTED })),
      approve: jest.fn(async () => sampleCommission({ status: commission.CommissionStatus.APPROVED })),
      reject: jest.fn(async () => sampleCommission({ status: commission.CommissionStatus.REJECTED })),
      generatePayouts: jest.fn(async () => sampleCommission({ status: commission.CommissionStatus.PAYOUTS_GENERATED })),
      markPaid: jest.fn(async () => sampleCommission({ status: commission.CommissionStatus.PAID })),
    },
    health: jest.fn(
      async (name: string) => new common.HealthStatus({ service: name, version: "1.0", state: common.HealthState.OK, checks: {} }),
    ),
  } as never;
}

export interface MakeAppOptions {
  clients?: FakeClients;
  /** Injected clock (epoch ms) for token expiry tests. */
  clock?: { now: number };
}

/** The gateway over fake services, an in-memory refresh store, a captured log and the audit events it records. */
export function makeApp(options: MakeAppOptions = {}) {
  const clients = options.clients ?? fakeClients();
  const logLines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: "info", formatters: { level: (label) => ({ level: label }) } },
    { write: (line: string) => void logLines.push(JSON.parse(line)) },
  );
  const refreshStore = new MemoryRefreshStore();
  const now = options.clock ? () => options.clock!.now : undefined;
  const audits: AuditRecord[] = [];
  const app = createApp({ config, clients, logger, refreshStore, now, recordAudit: (event) => void audits.push(event) }).callback();
  return { app, clients, refreshStore, audits: () => audits, logs: () => logLines };
}

/** An Authorization header for the demo user holding the role, signed like the gateway does. */
export async function authFor(role: Role, now?: () => number): Promise<{ Authorization: string }> {
  const token = await new AccessTokens(SECRET, config.accessTokenTtlSeconds, now).sign(userFor(role));
  return { Authorization: `Bearer ${token}` };
}

/** Logs in through the API and returns the response body. */
export async function login(app: ReturnType<typeof makeApp>["app"], username: string, password = PASSWORD) {
  return request(app).post("/api/v3/auth/login").send({ username, password });
}
