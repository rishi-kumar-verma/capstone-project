export interface User {
  id: string;
  username?: string;
  name: string;
  role: string;
}

export type Flags = Record<string, boolean>;

export interface Party {
  role: string;
  name: string;
  email?: string;
  organization?: string;
}

export interface Milestone {
  id: string;
  type: string;
  title: string;
  dueDate: string;
  ownerRole: string;
  status: string;
  health: string;
  dependsOn: string[];
  evidence?: string;
  completedAt?: string;
  completedBy?: string;
}

export interface TransactionSummary {
  total: number;
  done: number;
  atRisk: number;
  overdue: number;
}

export interface Transaction {
  id: string;
  propertyAddress: string;
  office: string;
  coordinatorId: string;
  acceptedDate: string;
  closingDate: string;
  status: string;
  parties: Party[];
  milestones: Milestone[];
  summary: TransactionSummary;
  createdAt: string;
}

export interface PageInfo {
  page: number;
  pageSize: number;
  total: number;
}

export interface TransactionList {
  items: Transaction[];
  page: PageInfo;
}

export interface TransactionView {
  transaction: Transaction;
  flags: Flags;
  experiments: Record<string, string>;
}

export interface NewTransaction {
  propertyAddress: string;
  office: string;
  acceptedDate: string;
  closingDate: string;
  parties: Party[];
}

export interface ServiceHealth {
  name: string;
  state: string;
  version: string | null;
  checks: Record<string, string>;
}

export interface SystemHealth {
  gateway: { state: string; version: string };
  services: ServiceHealth[];
}

export interface FieldError {
  field: string;
  message: string;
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
  body?: unknown;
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
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    credentials: "same-origin",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

export const api = {
  session: () => request<{ user: User; flags: Flags }>("/bff/session"),
  login: (username: string, password: string) =>
    request<{ user: User }>("/bff/login", { method: "POST", body: { username, password } }),
  logout: () => request<void>("/bff/logout", { method: "POST", body: {} }),
  listTransactions: ({ q, status, page = 1, pageSize = 20 }: TransactionQuery) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    return request<TransactionList>(`/bff/api/transactions?${params}`);
  },
  createTransaction: (transaction: NewTransaction, idempotencyKey: string) =>
    request<Transaction>("/bff/api/transactions", { method: "POST", body: transaction, idempotencyKey }),
  transactionView: (id: string) => request<TransactionView>(`/bff/views/transaction/${encodeURIComponent(id)}`),
  completeMilestone: (transactionId: string, milestoneId: string, evidence?: string) =>
    request<Transaction>(
      `/bff/api/transactions/${encodeURIComponent(transactionId)}/milestones/${encodeURIComponent(milestoneId)}/complete`,
      { method: "POST", body: evidence ? { evidence } : {} },
    ),
  systemHealth: () => request<SystemHealth>("/bff/api/system/health"),
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
