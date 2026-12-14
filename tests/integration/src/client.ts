/* eslint-disable @typescript-eslint/no-explicit-any -- test helpers read loosely shaped JSON replies; each test asserts the shape it needs. */
// Small HTTP helpers for the gateway (bearer tokens) and the web server (cookies).
import { randomUUID } from "node:crypto";
import type { CreateTransactionInput, LoginResponse, Role } from "@brokerflow/api-contracts";
import { demoPassword, STACK_URL } from "./env.js";

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export interface CallOptions {
  method?: string;
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export async function call<T = any>(base: string, path: string, options: CallOptions = {}): Promise<Reply<T>> {
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${base}${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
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

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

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
