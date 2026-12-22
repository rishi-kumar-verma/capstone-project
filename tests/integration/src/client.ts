/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read loosely shaped JSON replies; each test asserts the shape it needs. */
// Small HTTP helpers for the gateway (bearer tokens) and the web server (cookies).
import { randomUUID } from "node:crypto";
import type {
  Agent,
  AgentPage,
  ChecklistItemType,
  ComplianceFile,
  CreateTransactionInput,
  Listing,
  LoginResponse,
  PageInfo,
  PartnerTask,
  Role,
  Transaction,
} from "@brokerflow/api-contracts";
import { demoPassword, STACK_URL } from "./env.js";
import { pdf } from "./files.js";

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export interface CallOptions {
  method?: string;
  token?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, in place of a JSON body. */
  file?: { content: Buffer; type: string; name: string };
  headers?: Record<string, string>;
}

export async function call<T = any>(base: string, path: string, options: CallOptions = {}): Promise<Reply<T>> {
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.file) {
    headers["Content-Type"] = options.file.type;
    headers["X-File-Name"] = encodeURIComponent(options.file.name);
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const json = options.body === undefined ? undefined : JSON.stringify(options.body);
  const body = options.file ? new Uint8Array(options.file.content) : json;
  const res = await fetch(`${base}${path}`, { method: options.method ?? (body === undefined ? "GET" : "POST"), headers, body });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
}

/** The gateway's API (/api/v3). */
export const gateway = <T = any>(path: string, options?: CallOptions) => call<T>(STACK_URL, `/api/v3${path}`, options);

/** The seven demo users (platform/gateway/src/auth/users.ts). */
export const DEMO_USERS: Record<string, Role> = {
  coordinator: "coordinator",
  compliance: "compliance",
  finance: "finance",
  office: "office_manager",
  broker: "managing_broker",
  agent: "agent",
  admin: "admin",
};

export const usernameFor = (role: Role) => Object.keys(DEMO_USERS).find((u) => DEMO_USERS[u] === role)!;

export async function login(username: string): Promise<LoginResponse> {
  const res = await gateway<LoginResponse>("/auth/login", { body: { username, password: demoPassword() } });
  if (res.status !== 200) throw new Error(`login ${username}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

const tokens = new Map<string, string>();
/** An access token for a demo user, cached for the run (they last 15 minutes). */
export async function tokenFor(username: string): Promise<string> {
  if (!tokens.has(username)) tokens.set(username, (await login(username)).accessToken);
  return tokens.get(username)!;
}

/** A GET as a demo user. */
export const getAs = async <T = any>(username: string, path: string) => gateway<T>(path, { token: await tokenFor(username) });

/** A POST as a demo user. */
export const postAs = async <T = any>(username: string, path: string, body: object = {}) => gateway<T>(path, { token: await tokenFor(username), body });

/** The body of a reply that must have succeeded, for the helpers that prepare a test. */
function must<T>({ status, body }: Reply<T>): T {
  if (status >= 300) throw new Error(`${status} ${JSON.stringify(body)}`);
  return body;
}

/** Polls until probe returns a value: the outbox relay delivers within about a second. */
export async function eventually<T>(probe: () => Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`not seen within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** The first match in a paged list, from whichever page it is on. path may hold filters. */
export async function findInPages<T>(username: string, path: string, match: (item: T) => boolean): Promise<T | undefined> {
  const pages = `${path}${path.includes("?") ? "&" : "?"}pageSize=100`;
  for (let page = 1; ; page++) {
    const { items, page: info } = must(await getAs<{ items: T[]; page: PageInfo }>(username, `${pages}&page=${page}`));
    const found = items.find(match);
    if (found || page * 100 >= info.total) return found;
  }
}

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** A valid create body with an address unique to this run, so tests can find their own records. */
export function newTransaction(overrides: Partial<CreateTransactionInput> = {}): CreateTransactionInput & { propertyAddress: string } {
  const accepted = new Date();
  const closing = new Date(accepted.getTime() + 45 * 24 * 3600 * 1000);
  return {
    propertyAddress: `${Math.floor(Math.random() * 900 + 100)} Integration Way ${randomUUID().slice(0, 8)}`,
    office: "Integration",
    acceptedDate: isoDate(accepted),
    closingDate: isoDate(closing),
    parties: [
      { role: "buyer", name: "Ivy Buyer", email: "ivy@example.com" },
      { role: "seller", name: "Sid Seller" },
    ],
    ...overrides,
  } as CreateTransactionInput & { propertyAddress: string };
}

export const AGENT_PARTY = { role: "buyer_agent" as const, name: "Riley Agent", email: "agent@brokerflow.example" };

export async function create(username: string, body = newTransaction(), key = randomUUID()) {
  return gateway("/transactions", { token: await tokenFor(username), body, headers: { "Idempotency-Key": key } });
}

/** Riley, the demo agent: a sign-in, and an agent record once onboarded (demo step 1). */
export const RILEY = { name: "Riley Agent", email: "agent@brokerflow.example" };

/** A seeded office's id, by name ("Downtown", "Uptown", "Waterfront"). */
export async function officeId(name: string): Promise<string> {
  const res = await gateway<{ items: { id: string; name: string }[] }>("/offices", { token: await tokenFor("office") });
  const office = res.body.items.find((o) => o.name === name);
  if (!office) throw new Error(`no office named ${name}`);
  return office.id;
}

/** An onboarding body with a name, email and license number unique to this run. */
export function newAgent(office: string) {
  const tag = randomUUID().slice(0, 8);
  return {
    name: `Ira Agent ${tag}`,
    email: `ira-${tag}@example.com`,
    officeId: office,
    license: { state: "TX", number: `TX-${tag.toUpperCase()}`, expiresOn: isoDate(new Date(Date.now() + 365 * 24 * 3600 * 1000)) },
  };
}

/** A register-property body with an address unique to this run. */
export function newListing(agentEmail: string) {
  return {
    address: `${Math.floor(Math.random() * 900 + 100)} Listing Lane ${randomUUID().slice(0, 8)}`,
    city: "Austin",
    state: "TX",
    postalCode: "78701",
    type: "single_family",
    bedrooms: 3,
    bathrooms: 2,
    sellerName: "Sam Seller",
    sellerEmail: "sam@example.com",
    listPrice: 512000,
    agentEmail,
  };
}

/** Riley onboarded at Downtown with a verified license: demo steps 1-2, done once per stack. */
export async function ensureRileyVerified(): Promise<Agent> {
  const office = await tokenFor("office");
  const found = await gateway<AgentPage>(`/agents?q=${encodeURIComponent(RILEY.email)}`, { token: office });
  let agent = found.body.items.find((a) => a.email === RILEY.email);
  if (!agent) {
    const res = await gateway<Agent>("/agents", {
      token: office,
      body: { ...RILEY, officeId: await officeId("Downtown"), license: { state: "TX", number: "TX-0600001", expiresOn: "2030-12-31" } },
    });
    if (res.status !== 201) throw new Error(`onboarding Riley: ${res.status} ${JSON.stringify(res.body)}`);
    agent = res.body;
  }
  if (agent.license.status === "rejected") {
    const license = { state: agent.license.state, number: agent.license.number, expiresOn: "2030-12-31" };
    agent = (await gateway<Agent>(`/agents/${agent.id}/license`, { token: office, method: "PUT", body: license })).body;
  }
  if (agent.license.status === "pending") {
    agent = (await gateway<Agent>(`/agents/${agent.id}/license/verify`, { token: await tokenFor("broker"), body: {} })).body;
  }
  if (!agent.mayList) throw new Error(`Riley may not list: ${JSON.stringify(agent)}`);
  return agent;
}

/** Uploads a file to one of the transaction's checklist items. */
export async function upload(
  username: string,
  transactionId: string,
  item: ChecklistItemType,
  content: Buffer,
  { type = "application/pdf", name = `${item}.pdf` } = {},
) {
  return gateway<ComplianceFile>(`/transactions/${transactionId}/documents?item=${item}`, {
    token: await tokenFor(username),
    file: { content, type, name },
  });
}

export const checklistItem = (file: ComplianceFile, type: ChecklistItemType) => file.items.find((i) => i.type === type)!;
export const latestVersion = (file: ComplianceFile, type: ChecklistItemType) => checklistItem(file, type).versions[0]!;

/** Sends an item's document for signature and records every signature. */
export async function signDocument(transactionId: string, file: ComplianceFile, type: ChecklistItemType): Promise<ComplianceFile> {
  const { id } = latestVersion(file, type);
  let signed = must(await postAs<ComplianceFile>("coordinator", `/transactions/${transactionId}/documents/${id}/signatures`));
  for (const signer of latestVersion(signed, type).signers) {
    signed = must(await postAs<ComplianceFile>("coordinator", `/transactions/${transactionId}/signers/${signer.id}/sign`));
  }
  return signed;
}

/** Demo steps 10-13 in one go: every document uploaded, signed and accepted, and the file approved. */
export async function approveFile(transactionId: string): Promise<ComplianceFile> {
  let file = must(await postAs<ComplianceFile>("coordinator", `/transactions/${transactionId}/checklist`));
  for (const { type } of file.items) file = must(await upload("coordinator", transactionId, type, pdf(type)));
  for (const { type, signedBy } of file.items) {
    if (signedBy.length > 0) file = await signDocument(transactionId, file, type);
  }
  for (const { type } of file.items) {
    const { id } = latestVersion(file, type);
    file = must(await postAs<ComplianceFile>("compliance", `/transactions/${transactionId}/documents/${id}/review`, { decision: "accepted" }));
  }
  return must(await postAs<ComplianceFile>("compliance", `/transactions/${transactionId}/checklist/approve`));
}

/** Demo steps 3-7 in one go: Riley's listing under contract, and the transaction opened from its accepted offer. */
export async function openSale(): Promise<{ listing: Listing; transaction: Transaction }> {
  await ensureRileyVerified();
  const draft = must(await postAs<Listing>("agent", "/listings", newListing(RILEY.email)));
  must(await postAs("agent", `/listings/${draft.id}/publish`));
  const { offers } = must(await postAs<Listing>("agent", `/listings/${draft.id}/offers`, { buyerName: "Alex Buyer", amount: 500000 }));
  const offerId = offers[0]!.id;
  const listing = must(await postAs<Listing>("agent", `/offers/${offerId}/accept`));
  const closingDate = isoDate(new Date(Date.now() + 30 * 24 * 3600 * 1000));
  const transaction = must(await postAs<Transaction>("coordinator", "/transactions/from-offer", { offerId, closingDate }));
  return { listing, transaction };
}

/** Demo steps 3-14 in one go: a sale opened from an offer ($500,000), every milestone done, the file approved, and Closing completed. */
export async function closeSale(): Promise<{ listing: Listing; transaction: Transaction }> {
  const { listing, transaction } = await openSale();
  const complete = async (id: string) =>
    must(await postAs<Transaction>("coordinator", `/transactions/${transaction.id}/milestones/${id}/complete`));
  for (const { id, type } of transaction.milestones) {
    if (type !== "closing") await complete(id);
  }
  await approveFile(transaction.id);
  const closing = transaction.milestones.find((m) => m.type === "closing")!;
  const closed = await complete(closing.id);
  if (closed.status !== "closed") throw new Error(`the sale did not close: ${closed.status}`);
  return { listing, transaction: closed };
}

/** Assigns a partner task as the coordinator. */
export async function assignTask(transactionId: string, overrides: object = {}, key: string = randomUUID()) {
  return gateway<PartnerTask>(`/transactions/${transactionId}/partner-tasks`, {
    token: await tokenFor("coordinator"),
    body: { partnerType: "title", title: "Title search", company: "Lone Star Title", slaHours: 240, ...overrides },
    headers: { "Idempotency-Key": key },
  });
}

/** Gives a partner task a status as the coordinator. */
export const updateTask = (transactionId: string, taskId: string, status: string, note?: string) =>
  postAs<PartnerTask>("coordinator", `/transactions/${transactionId}/partner-tasks/${taskId}/status`, { status, note });
