import { describe, expect, test } from "@jest/globals";
import permissions from "@brokerflow/security/permissions.json" with { type: "json" };
import { ROLES, type Role } from "@brokerflow/security";
import { AGENT_PARTY, gateway, newTransaction, tokenFor, usernameFor } from "./client.js";

const MATRIX = permissions as Record<string, Record<string, string>>;
const UNKNOWN_ID = "00000000-0000-0000-0000-000000000000";
const UNKNOWN = `/transactions/${UNKNOWN_ID}`;

const ROUTES: { method: "GET" | "POST"; path: string; permission: string; body?: (role: Role) => object }[] = [
  { method: "GET", path: "/transactions", permission: "transaction:read" },
  { method: "GET", path: "/transactions/stats", permission: "transaction:read" },
  { method: "GET", path: "/transactions/00000000-0000-0000-0000-000000000000", permission: "transaction:read" },
  {
    method: "POST",
    path: "/transactions",
    permission: "transaction:create",
    body: (role) => newTransaction(role === "agent" ? { parties: [...newTransaction().parties, AGENT_PARTY] } : {}),
  },
  {
    method: "POST",
    path: "/transactions/00000000-0000-0000-0000-000000000000/milestones/m-1/complete",
    permission: "milestone:complete",
    body: () => ({}),
  },
  { method: "GET", path: "/system/health", permission: "system:health" },
  { method: "GET", path: "/agents", permission: "agent:read" },
  { method: "GET", path: "/listings", permission: "listing:read" },
  { method: "GET", path: "/offers/ready-to-open", permission: "transaction:create" },
  { method: "GET", path: `${UNKNOWN}/documents`, permission: "transaction:read" },
  // Past the permission check, JSON is the wrong type for an upload: 415.
  { method: "POST", path: `${UNKNOWN}/documents?item=loan_approval`, permission: "document:upload", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/checklist`, permission: "checklist:manage", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/checklist/approve`, permission: "compliance:review", body: () => ({}) },
  { method: "GET", path: "/compliance/files", permission: "compliance:review" },
  { method: "GET", path: `${UNKNOWN}/closing-readiness`, permission: "transaction:read" },
  { method: "GET", path: `${UNKNOWN}/partner-tasks`, permission: "transaction:read" },
  // Past the permission check, an empty request is invalid: 400.
  { method: "POST", path: `${UNKNOWN}/partner-tasks`, permission: "partner:manage", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/partner-tasks/${UNKNOWN_ID}/status`, permission: "partner:manage", body: () => ({}) },
  { method: "GET", path: "/partner-tasks", permission: "partner:read" },
  { method: "GET", path: "/commission-plans", permission: "commission:read" },
  // Past the permission check, an empty request is invalid: 400.
  { method: "POST", path: "/commission-plans", permission: "commission:plans", body: () => ({}) },
  { method: "GET", path: "/commissions", permission: "commission:read" },
  { method: "GET", path: `${UNKNOWN}/commission`, permission: "commission:read" },
  { method: "POST", path: `${UNKNOWN}/commission`, permission: "commission:prepare", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/commission/submit`, permission: "commission:prepare", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/commission/approve`, permission: "commission:approve", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/commission/reject`, permission: "commission:approve", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/commission/payouts`, permission: "commission:prepare", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/commission/payouts/${UNKNOWN_ID}/paid`, permission: "commission:prepare", body: () => ({}) },
];

// Generated from permissions.json, as the gateway's unit test is, but over HTTP against the real stack.
describe("permission matrix on the running gateway", () => {
  for (const role of ROLES) {
    for (const route of ROUTES) {
      const allowed = role in MATRIX[route.permission]!;
      test(`${role} ${route.method} ${route.path} → ${allowed ? "allowed" : "403"}`, async () => {
        const res = await gateway(route.path, {
          method: route.method,
          token: await tokenFor(usernameFor(role)),
          body: route.body?.(role),
        });
        if (allowed) {
          // Allowed means past the permission check: unknown ids still answer 404.
          expect([401, 403]).not.toContain(res.status);
          expect(res.status).toBeLessThan(500);
        } else {
          expect(res.status).toBe(403);
          expect(res.body.error.code).toBe("forbidden");
        }
      });
    }
  }
});
