import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import type { AuditEntry, Milestone, Permissions, SessionView, Transaction, User } from "./api";
import { useSession } from "./store/session";

export interface MockResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Handler = MockResponse | ((init: RequestInit & { url: string }) => MockResponse);

/** Stubs fetch with "METHOD /path" handlers (the query string is ignored when matching). */
export function mockFetch(routes: Record<string, Handler>) {
  const fn = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const key = `${(init.method ?? "GET").toUpperCase()} ${url.split("?")[0]}`;
    const handler = routes[key];
    if (!handler) throw new Error(`unexpected fetch ${key}`);
    const res = typeof handler === "function" ? handler({ ...init, url }) : handler;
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
  coordinator: { "transaction:read": "all", "transaction:create": "all", "milestone:complete": "all" },
  compliance: { "transaction:read": "all", "audit:read": "all" },
  finance: { "transaction:read": "all" },
  agent: { "transaction:read": "own", "transaction:create": "own" },
  admin: { "transaction:read": "all", "system:health": "all", "audit:read": "all" },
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
