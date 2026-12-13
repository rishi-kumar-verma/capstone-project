import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router";
import { vi } from "vitest";
import type { Transaction, Milestone } from "./api";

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

const TITLES: Record<string, string> = {
  earnest_money: "Earnest money deposit",
  inspection: "Home inspection",
  appraisal: "Appraisal",
  financing: "Financing approval",
  final_walkthrough: "Final walkthrough",
  closing: "Closing",
};

export function milestone(type: string, over: Partial<Milestone> = {}): Milestone {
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
      milestone("earnest_money", { dueDate: "2027-01-07", status: "done", health: "complete", completedAt: "2027-01-06T10:00:00Z", completedBy: "u-coordinator", evidence: "Receipt #44" }),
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

export const coordinator = { id: "u-coordinator", username: "coordinator", name: "Casey Coordinator", role: "coordinator" };
export const finance = { id: "u-finance", username: "finance", name: "Avery Finance", role: "finance" };
export const flags = { transactionTimeline: true, systemStatusPage: true, milestoneEvidence: true };
