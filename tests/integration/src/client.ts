/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read loosely shaped JSON replies; each test asserts the shape it needs. */
// Small HTTP helpers for the gateway (bearer tokens) and the web server (cookies).
import { randomUUID } from "node:crypto";
import type {
  Agent,
  AgentPage,
  ChecklistItemType,
  ComplianceFile,
  CreateTransactionInput,
  LoginResponse,
  Role,
} from "@brokerflow/api-contracts";
import { demoPassword, STACK_URL } from "./env.js";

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
