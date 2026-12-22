// The React app talks only to the BFF (same origin, session cookie). Types come from @brokerflow/api-contracts,
// the schemas the gateway validates with, so the app and the API cannot drift apart.
import type {
  Agent,
  AgentPage,
  AssignPartnerTaskRequest,
  AuditEntry,
  AuditOutcome,
  AuditPage,
  ChecklistItem,
  ChecklistItemType,
  ClosingReadiness,
  ComplianceFile,
  ComplianceFilePage,
  ComplianceFileSummary,
  CalculateCommissionRequest,
  Commission,
  CommissionPage,
  CommissionPlan,
  CommissionPlanList,
  CommissionView,
  CreateCommissionPlanRequest,
  CreateFromOfferRequest,
  CreateTransactionInput,
  DocumentSigner,
  DocumentVersion,
  FieldError,
  LicenseInput,
  Listing,
  ListingPage,
  LoginResponse,
  Milestone,
  Offer,
  OfferWithListing,
  OfficeList,
  OnboardAgentRequest,
  PartnerTask,
  PartnerTaskList,
  PartnerTaskPage,
  Party,
  Permission,
  Permissions,
  ReadyToOpen,
  RecordOfferRequest,
  RegisterPropertyRequest,
  ReviewDocumentRequest,
  Scope,
  SessionView,
  SystemHealth,
  Transaction,
  TransactionPage,
  TransactionStats,
  TransactionStatus,
  UpdatePartnerTaskRequest,
  User,
} from "@brokerflow/api-contracts";

export type {
  Agent,
  AgentPage,
  AssignPartnerTaskRequest,
  AuditEntry,
  AuditOutcome,
  AuditPage,
  ChecklistItem,
  ChecklistItemType,
  ClosingReadiness,
  ComplianceFile,
  ComplianceFilePage,
  ComplianceFileSummary,
  CalculateCommissionRequest,
  Commission,
  CommissionPage,
  CommissionPlan,
  CommissionPlanList,
  CommissionView,
  CreateCommissionPlanRequest,
  CreateFromOfferRequest,
  CreateTransactionInput,
  DocumentSigner,
  DocumentVersion,
  FieldError,
  LicenseInput,
  Listing,
  ListingPage,
  Milestone,
  Offer,
  OfferWithListing,
  OfficeList,
  OnboardAgentRequest,
  PartnerTask,
  PartnerTaskList,
  PartnerTaskPage,
  Party,
  Permission,
  Permissions,
  ReadyToOpen,
  RecordOfferRequest,
  RegisterPropertyRequest,
  Scope,
  SessionView,
  SystemHealth,
  Transaction,
  TransactionPage,
  TransactionStats,
  TransactionStatus,
  UpdatePartnerTaskRequest,
  User,
};

export interface AuditLogQuery {
  actor?: string;
  action?: string;
  outcome?: string;
  from?: string;
  to?: string;
  page?: number;
}

export type Flags = SessionView["flags"];
export type Experiments = SessionView["experiments"];

/** GET /bff/views/transaction/:id: the transaction plus what the page needs to render it. */
export interface TransactionView {
  transaction: Transaction;
  flags: Flags;
  experiments: Experiments;
}

/** A failed BFF call, carrying the `{ error: { code, message, fields } }` envelope. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: FieldError[] = [],
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, in place of a JSON body. Its name travels in a header: URLs end up in logs. */
  file?: File;
  idempotencyKey?: string;
}

let unauthorizedHandler: (() => void) | undefined;

/** Called when the BFF says the session is gone, so the app can send the user to sign in. */
export function setUnauthorizedHandler(handler: (() => void) | undefined) {
  unauthorizedHandler = handler;
}

const SESSION_PATHS = new Set(["/bff/login", "/bff/session"]);

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.file) {
    headers["Content-Type"] = options.file.type;
    headers["X-File-Name"] = encodeURIComponent(options.file.name);
  }
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    credentials: "same-origin",
    body: options.file ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const envelope = (data ?? {}) as {
      error?: { code?: string; message?: string; fields?: FieldError[] };
      requestId?: string;
    };
    if (res.status === 401 && !SESSION_PATHS.has(path)) unauthorizedHandler?.();
    throw new ApiError(
      res.status,
      envelope.error?.code ?? `http_${res.status}`,
      envelope.error?.message ?? `Request failed (${res.status})`,
      envelope.error?.fields ?? [],
      envelope.requestId,
    );
  }
  return data as T;
}

export interface TransactionQuery {
  q?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

/** A list page's query: search text, status, page. */
export interface ListQuery {
  q?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

function listParams({ q, status, page = 1, pageSize = 20 }: ListQuery): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  return params.toString();
}

const enc = encodeURIComponent;

const documentsPath = (transactionId: string) => `/bff/api/transactions/${enc(transactionId)}/documents`;

const commissionPath = (transactionId: string) => `/bff/api/transactions/${enc(transactionId)}/commission`;

const partnerTasksPath = (transactionId: string) => `/bff/api/transactions/${enc(transactionId)}/partner-tasks`;

/** Opens one version in the browser. */
export const documentUrl = (transactionId: string, documentId: string) => `${documentsPath(transactionId)}/${enc(documentId)}/content`;

export const api = {
  session: () => request<SessionView>("/bff/session"),
  login: (username: string, password: string) =>
    request<Pick<LoginResponse, "user">>("/bff/login", { method: "POST", body: { username, password } }),
  logout: () => request<void>("/bff/logout", { method: "POST", body: {} }),
  listTransactions: ({ q, status, page = 1, pageSize = 20 }: TransactionQuery) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    return request<TransactionPage>(`/bff/api/transactions?${params}`);
  },
  stats: () => request<TransactionStats>("/bff/api/transactions/stats"),
  createTransaction: (transaction: CreateTransactionInput, idempotencyKey: string) =>
    request<Transaction>("/bff/api/transactions", { method: "POST", body: transaction, idempotencyKey }),
  transactionView: (id: string) => request<TransactionView>(`/bff/views/transaction/${encodeURIComponent(id)}`),
  completeMilestone: (transactionId: string, milestoneId: string, evidence?: string) =>
    request<Transaction>(
      `/bff/api/transactions/${encodeURIComponent(transactionId)}/milestones/${encodeURIComponent(milestoneId)}/complete`,
      { method: "POST", body: evidence ? { evidence } : {} },
    ),
  systemHealth: () => request<SystemHealth>("/bff/api/system/health"),
  transactionActivity: (id: string, page = 1, pageSize = 20) =>
    request<AuditPage>(`/bff/api/transactions/${encodeURIComponent(id)}/activity?page=${page}&pageSize=${pageSize}`),
  auditLog: (query: AuditLogQuery) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(key, String(value));
    return request<AuditPage>(`/bff/api/audit?${params}`);
  },
  offices: () => request<OfficeList>("/bff/api/offices"),
  listAgents: (query: ListQuery) => request<AgentPage>(`/bff/api/agents?${listParams(query)}`),
  onboardAgent: (body: OnboardAgentRequest) => request<Agent>("/bff/api/agents", { method: "POST", body }),
  agent: (id: string) => request<Agent>(`/bff/api/agents/${enc(id)}`),
  /** The signed-in agent's own record; 404 when they have not been onboarded. */
  myAgent: () => request<Agent>("/bff/api/agents/me"),
  verifyLicense: (id: string) => request<Agent>(`/bff/api/agents/${enc(id)}/license/verify`, { method: "POST", body: {} }),
  rejectLicense: (id: string, reason: string) =>
    request<Agent>(`/bff/api/agents/${enc(id)}/license/reject`, { method: "POST", body: { reason } }),
  updateLicense: (id: string, license: LicenseInput) => request<Agent>(`/bff/api/agents/${enc(id)}/license`, { method: "PUT", body: license }),
  listListings: (query: ListQuery) => request<ListingPage>(`/bff/api/listings?${listParams(query)}`),
  registerProperty: (body: RegisterPropertyRequest) => request<Listing>("/bff/api/listings", { method: "POST", body }),
  listing: (id: string) => request<Listing>(`/bff/api/listings/${enc(id)}`),
  publishListing: (id: string) => request<Listing>(`/bff/api/listings/${enc(id)}/publish`, { method: "POST", body: {} }),
  recordOffer: (listingId: string, body: RecordOfferRequest) =>
    request<Listing>(`/bff/api/listings/${enc(listingId)}/offers`, { method: "POST", body }),
  acceptOffer: (id: string) => request<Listing>(`/bff/api/offers/${enc(id)}/accept`, { method: "POST", body: {} }),
  rejectOffer: (id: string, reason?: string) =>
    request<Listing>(`/bff/api/offers/${enc(id)}/reject`, { method: "POST", body: reason ? { reason } : {} }),
  readyToOpen: () => request<ReadyToOpen>("/bff/api/offers/ready-to-open"),
  offer: (id: string) => request<OfferWithListing>(`/bff/api/offers/${enc(id)}`),
  openTransaction: (body: CreateFromOfferRequest, idempotencyKey: string) =>
    request<Transaction>("/bff/api/transactions/from-offer", { method: "POST", body, idempotencyKey }),
  complianceFile: (transactionId: string) => request<ComplianceFile>(documentsPath(transactionId)),
  uploadDocument: (transactionId: string, item: ChecklistItemType, file: File) =>
    request<ComplianceFile>(`${documentsPath(transactionId)}?item=${item}`, { method: "POST", file }),
  generateChecklist: (transactionId: string) =>
    request<ComplianceFile>(`/bff/api/transactions/${enc(transactionId)}/checklist`, { method: "POST", body: {} }),
  sendForSignature: (transactionId: string, documentId: string) =>
    request<ComplianceFile>(`${documentsPath(transactionId)}/${enc(documentId)}/signatures`, { method: "POST", body: {} }),
  recordSignature: (transactionId: string, signerId: string) =>
    request<ComplianceFile>(`/bff/api/transactions/${enc(transactionId)}/signers/${enc(signerId)}/sign`, { method: "POST", body: {} }),
  reviewDocument: (transactionId: string, documentId: string, body: ReviewDocumentRequest) =>
    request<ComplianceFile>(`${documentsPath(transactionId)}/${enc(documentId)}/review`, { method: "POST", body }),
  approveFile: (transactionId: string) =>
    request<ComplianceFile>(`/bff/api/transactions/${enc(transactionId)}/checklist/approve`, { method: "POST", body: {} }),
  complianceFiles: ({ state, page = 1 }: { state?: string; page?: number }) => {
    const params = new URLSearchParams(state ? { state } : {});
    params.set("page", String(page));
    params.set("pageSize", "20");
    return request<ComplianceFilePage>(`/bff/api/compliance/files?${params}`);
  },
  closingReadiness: (transactionId: string) =>
    request<ClosingReadiness>(`/bff/api/transactions/${enc(transactionId)}/closing-readiness`),
  partnerTasks: (transactionId: string) => request<PartnerTaskList>(partnerTasksPath(transactionId)),
  assignPartnerTask: (transactionId: string, body: AssignPartnerTaskRequest, idempotencyKey: string) =>
    request<PartnerTask>(partnerTasksPath(transactionId), { method: "POST", body, idempotencyKey }),
  updatePartnerTask: (transactionId: string, taskId: string, body: UpdatePartnerTaskRequest) =>
    request<PartnerTask>(`${partnerTasksPath(transactionId)}/${enc(taskId)}/status`, { method: "POST", body }),
  /** The tasks that are not done, across transactions. */
  openPartnerTasks: ({ partnerType, health, page = 1 }: { partnerType?: string; health?: string; page?: number }) => {
    const params = new URLSearchParams();
    if (partnerType) params.set("partnerType", partnerType);
    if (health) params.set("health", health);
    params.set("page", String(page));
    params.set("pageSize", "20");
    return request<PartnerTaskPage>(`/bff/api/partner-tasks?${params}`);
  },
  commissionPlans: () => request<CommissionPlanList>("/bff/api/commission-plans"),
  createCommissionPlan: (body: CreateCommissionPlanRequest, idempotencyKey: string) =>
    request<CommissionPlan>("/bff/api/commission-plans", { method: "POST", body, idempotencyKey }),
  commission: (transactionId: string) => request<CommissionView>(commissionPath(transactionId)),
  calculateCommission: (transactionId: string, body: CalculateCommissionRequest, idempotencyKey: string) =>
    request<Commission>(commissionPath(transactionId), { method: "POST", body, idempotencyKey }),
  submitCommission: (transactionId: string) => request<Commission>(`${commissionPath(transactionId)}/submit`, { method: "POST", body: {} }),
  approveCommission: (transactionId: string) => request<Commission>(`${commissionPath(transactionId)}/approve`, { method: "POST", body: {} }),
  rejectCommission: (transactionId: string, reason: string) =>
    request<Commission>(`${commissionPath(transactionId)}/reject`, { method: "POST", body: { reason } }),
  generatePayouts: (transactionId: string) => request<Commission>(`${commissionPath(transactionId)}/payouts`, { method: "POST", body: {} }),
  markPayoutPaid: (transactionId: string, payoutId: string) =>
    request<Commission>(`${commissionPath(transactionId)}/payouts/${enc(payoutId)}/paid`, { method: "POST", body: {} }),
  commissions: ({ status, page = 1 }: { status?: string; page?: number }) => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    params.set("page", String(page));
    params.set("pageSize", "20");
    return request<CommissionPage>(`/bff/api/commissions?${params}`);
  },
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
