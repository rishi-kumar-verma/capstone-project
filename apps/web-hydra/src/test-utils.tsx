import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import type {
  Agent,
  AuditEntry,
  Commission,
  CommissionPlan,
  ChecklistItem,
  ChecklistItemType,
  ClosingReadiness,
  ComplianceFile,
  DocumentVersion,
  Listing,
  Milestone,
  Offer,
  PartnerTask,
  Permissions,
  SessionView,
  Transaction,
  User,
} from "./api";
import { useSession } from "./store/session";

export interface MockResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Handler = MockResponse | ((init: RequestInit & { url: string }) => MockResponse | Promise<MockResponse>);

/** Routes most pages trigger without a test asking about them. */
const DEFAULT_ROUTES: Record<string, Handler> = {
  "GET /bff/api/offers/ready-to-open": { body: { items: [] } },
  "GET /bff/api/transactions/d-1/documents": () => ({ body: complianceFile({ state: undefined }) }),
  "GET /bff/api/transactions/d-1/partner-tasks": { body: { items: [] } },
  "GET /bff/api/transactions/d-1/closing-readiness": () => ({ body: closingReadiness() }),
};

/** Stubs fetch with "METHOD /path" handlers (the query string is ignored when matching). */
export function mockFetch(routes: Record<string, Handler>) {
  const fn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const key = `${(init.method ?? "GET").toUpperCase()} ${url.split("?")[0]}`;
    const handler = routes[key] ?? DEFAULT_ROUTES[key];
    if (!handler) throw new Error(`unexpected fetch ${key}`);
    const res = typeof handler === "function" ? await handler({ ...init, url }) : handler;
    return new Response(res.body === undefined ? null : JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { "Content-Type": "application/json", ...res.headers },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

export function renderAt(ui: ReactElement, path = "/") {
  return render(<MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>);
}

// Mirrors platform/security/src/permissions.json for the roles the tests use.
const PERMISSIONS: Record<string, Permissions> = {
  coordinator: {
    "transaction:read": "all",
    "transaction:create": "all",
    "milestone:complete": "all",
    "listing:read": "all",
    "document:upload": "all",
    "checklist:manage": "all",
    "partner:read": "all",
    "partner:manage": "all",
  },
  compliance: { "transaction:read": "all", "audit:read": "all", "compliance:review": "all" },
  finance: { "transaction:read": "all", "commission:read": "all", "commission:prepare": "all" },
  office_manager: {
    "transaction:read": "all",
    "system:health": "all",
    "agent:read": "all",
    "agent:onboard": "all",
    "listing:read": "all",
    "listing:write": "all",
    "partner:read": "all",
  },
  managing_broker: {
    "transaction:read": "all",
    "system:health": "all",
    "audit:read": "all",
    "agent:read": "all",
    "license:verify": "all",
    "listing:read": "all",
    "listing:write": "all",
    "partner:read": "all",
    "commission:read": "all",
    "commission:approve": "all",
    "commission:plans": "all",
  },
  agent: {
    "transaction:read": "own",
    "transaction:create": "own",
    "listing:read": "own",
    "listing:write": "own",
    "document:upload": "own",
    "commission:read": "own",
  },
  admin: {
    "transaction:read": "all",
    "system:health": "all",
    "audit:read": "all",
    "agent:read": "all",
    "listing:read": "all",
    "partner:read": "all",
    "commission:read": "all",
  },
};

const person = (username: string, name: string, role: User["role"]): User => ({
  id: `u-${username}`,
  username,
  name,
  email: `${username}@brokerflow.example`,
  role,
});

export const coordinator = person("coordinator", "Casey Coordinator", "coordinator");
export const finance = person("finance", "Avery Finance", "finance");
export const agent = person("agent", "Riley Agent", "agent");
export const admin = person("admin", "Quinn Admin", "admin");
export const compliance = person("compliance", "Morgan Compliance", "compliance");
export const officeManager = person("office", "Jordan Office", "office_manager");
export const broker = person("broker", "Taylor Broker", "managing_broker");

export function sampleAgent(over: Partial<Agent> = {}): Agent {
  return {
    id: "a-1",
    name: "Riley Agent",
    email: "agent@brokerflow.example",
    office: { id: "o-1", name: "Downtown", region: "Central" },
    status: "onboarding",
    license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30", status: "pending" },
    createdAt: "2027-01-05T09:00:00Z",
    mayList: false,
    ...over,
  };
}

export function sampleOffer(over: Partial<Offer> = {}): Offer {
  return {
    id: "o-1",
    listingId: "l-1",
    buyer: { name: "Alex Buyer", email: "alex@example.com" },
    amount: 500000,
    status: "received",
    receivedAt: "2027-01-05T11:00:00Z",
    ...over,
  };
}

export function sampleListing(over: Partial<Listing> = {}): Listing {
  return {
    id: "l-1",
    property: { id: "p-1", address: "12 Harbour St", city: "Austin", state: "TX", postalCode: "78701", type: "single_family", bedrooms: 3, bathrooms: 2.5 },
    agent: { agentId: "a-1", name: "Riley Agent", email: "agent@brokerflow.example", office: "Downtown" },
    seller: { name: "Sam Seller", email: "sam@example.com" },
    listPrice: 512000,
    status: "draft",
    offerCount: 0,
    createdAt: "2027-01-05T09:00:00Z",
    offers: [],
    ...over,
  };
}

export function documentVersion(over: Partial<DocumentVersion> = {}): DocumentVersion {
  return {
    id: "doc-1",
    version: 1,
    fileName: "deal.pdf",
    contentType: "application/pdf",
    sizeBytes: 1000,
    sha256: "abc",
    uploadedBy: "u-coordinator",
    uploadedAt: "2027-01-06T09:00:00.000Z",
    signers: [],
    ...over,
  };
}

const SIGNED_BY: Record<ChecklistItemType, ChecklistItem["signedBy"]> = {
  purchase_agreement: ["buyer", "seller"],
  seller_disclosure: ["seller", "buyer"],
  inspection_report: [],
  appraisal_report: [],
  loan_approval: [],
  closing_disclosure: ["buyer"],
};

export function checklistItem(type: ChecklistItemType, over: Partial<ChecklistItem> = {}): ChecklistItem {
  return { type, signedBy: SIGNED_BY[type], status: "missing", versions: [], ...over };
}

/** A generated checklist with nothing uploaded; pass the items that differ. */
export function complianceFile(over: Partial<ComplianceFile> = {}, items: ChecklistItem[] = []): ComplianceFile {
  const types = Object.keys(SIGNED_BY) as ChecklistItemType[];
  return {
    transactionId: "d-1",
    items: types.map((type) => items.find((item) => item.type === type) ?? checklistItem(type)),
    state: "waiting",
    ...over,
  };
}

/** A loan approval that First Bank has just been given. */
export function partnerTask(over: Partial<PartnerTask> = {}): PartnerTask {
  return {
    id: "t-1",
    transactionId: "d-1",
    address: "12 Harbour St",
    partnerType: "mortgage",
    title: "Loan approval",
    company: "First Bank",
    slaHours: 504,
    dueAt: "2027-01-27T09:00:00.000Z",
    status: "assigned",
    health: "on_track",
    createdAt: "2027-01-06T09:00:00.000Z",
    history: [{ status: "assigned", recordedBy: "u-coordinator", recordedAt: "2027-01-06T09:00:00.000Z" }],
    ...over,
  };
}

/** What closing still needs, before anything is done about it; pass what differs. */
export function closingReadiness(over: Partial<ClosingReadiness> = {}): ClosingReadiness {
  return { ready: false, openMilestones: ["Appraisal", "Financing approval"], documentsApproved: false, openTasks: [], totalTasks: 0, ...over };
}

export function auditEntry(over: Partial<AuditEntry> = {}): AuditEntry {
  return {
    eventId: "e-1",
    occurredAt: "2026-12-13T12:00:00.000Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    actorName: "Casey Coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId: "d-1",
    outcome: "success",
    details: { milestoneId: "m-1", milestone: "Home inspection" },
    ...over,
  };
}
export const flags = { transactionTimeline: true, systemStatusPage: true, milestoneEvidence: true };

/** GET /bff/session body for a user. */
export function sessionView(user: User, overrides: Partial<SessionView> = {}): SessionView {
  return { user, permissions: PERMISSIONS[user.role] ?? {}, flags, experiments: {}, ...overrides };
}

/** Puts the session store in the signed-in state, as if GET /bff/session had answered. */
export function signIn(user: User, overrides: Partial<SessionView> = {}) {
  useSession.setState({ ...sessionView(user, overrides), status: "signed-in" });
}

const TITLES: Record<string, string> = {
  earnest_money: "Earnest money deposit",
  inspection: "Home inspection",
  appraisal: "Appraisal",
  financing: "Financing approval",
  final_walkthrough: "Final walkthrough",
  closing: "Closing",
};

export function milestone(type: Milestone["type"], over: Partial<Milestone> = {}): Milestone {
  return {
    id: `m-${type}`,
    type,
    title: TITLES[type] ?? type,
    dueDate: "2027-01-10",
    ownerRole: "coordinator",
    status: "pending",
    health: "on_track",
    dependsOn: [],
    ...over,
  };
}

export function sampleTransaction(over: Partial<Transaction> = {}): Transaction {
  return {
    id: "d-1",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status: "active",
    parties: [
      { role: "buyer", name: "Alex Buyer", email: "alex@example.com" },
      { role: "seller", name: "Sam Seller" },
    ],
    milestones: [
      milestone("earnest_money", {
        dueDate: "2027-01-07",
        status: "done",
        health: "complete",
        completedAt: "2027-01-06T10:00:00Z",
        completedBy: "u-coordinator",
        evidence: "Receipt #44",
      }),
      milestone("inspection", { dueDate: "2027-01-14" }),
      milestone("appraisal", { dueDate: "2027-01-25", health: "at_risk" }),
      milestone("financing", { dueDate: "2027-02-05", dependsOn: ["appraisal"] }),
      milestone("final_walkthrough", { dueDate: "2027-02-14", dependsOn: ["inspection"] }),
      milestone("closing", {
        dueDate: "2027-02-15",
        dependsOn: ["earnest_money", "inspection", "appraisal", "financing", "final_walkthrough"],
      }),
    ],
    summary: { total: 6, done: 1, atRisk: 1, overdue: 0 },
    createdAt: "2027-01-04T10:00:00Z",
    ...over,
  };
}

export function commissionPlan(over: Partial<CommissionPlan> = {}): CommissionPlan {
  return { id: "plan-standard", name: "Standard 70/30", agentSplitBps: 7000, brokerageFee: 395, referralBps: 2500, ...over };
}

/** A calculated commission on a $500,000 sale at 3%: $15,000.00 gross, $10,105.00 agent net. */
export function sampleCommission(over: Partial<Commission> = {}): Commission {
  return {
    id: "c-1",
    transactionId: "d-1",
    propertyAddress: "12 Harbour St",
    agentId: "a-1",
    agentName: "Riley Agent",
    planId: "plan-standard",
    planName: "Standard 70/30",
    breakdown: {
      currency: "USD",
      salePrice: 500000,
      rateBps: 300,
      gross: 15000,
      referralPayee: undefined,
      referralBps: 0,
      referral: 0,
      agentSplitBps: 7000,
      agentShare: 10500,
      brokerageShare: 4500,
      brokerageFee: 395,
      agentNet: 10105,
      brokerageTotal: 4895,
    },
    status: "draft",
    preparedBy: "u-finance",
    preparedAt: "2027-02-20T10:00:00.000Z",
    payouts: [],
    ...over,
  };
}
