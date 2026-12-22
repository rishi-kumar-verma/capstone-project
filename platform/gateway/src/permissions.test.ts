import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import permissions from "@brokerflow/security/permissions.json" with { type: "json" };
import { ROLES, type Role } from "@brokerflow/security";
import { authFor, createBodyFor, makeApp, onboardBody, PDF, registerBody, userFor } from "./test-helpers.js";

type Method = "get" | "post" | "put";
const ROUTES: { method: Method; path: string; permission: keyof typeof permissions; body?: (role: Role) => object; type?: string }[] = [
  { method: "get", path: "/api/v3/transactions", permission: "transaction:read" },
  { method: "get", path: "/api/v3/transactions/stats", permission: "transaction:read" },
  { method: "get", path: "/api/v3/transactions/t-1", permission: "transaction:read" },
  { method: "post", path: "/api/v3/transactions", permission: "transaction:create", body: createBodyFor },
  { method: "post", path: "/api/v3/transactions/t-1/milestones/m-1/complete", permission: "milestone:complete", body: () => ({}) },
  { method: "get", path: "/api/v3/system/health", permission: "system:health" },
  { method: "get", path: "/api/v3/transactions/t-1/activity", permission: "transaction:read" },
  { method: "get", path: "/api/v3/audit", permission: "audit:read" },
  { method: "get", path: "/api/v3/offices", permission: "agent:read" },
  { method: "get", path: "/api/v3/agents", permission: "agent:read" },
  { method: "post", path: "/api/v3/agents", permission: "agent:onboard", body: onboardBody },
  { method: "get", path: "/api/v3/agents/me", permission: "listing:write" },
  { method: "get", path: "/api/v3/agents/a-1", permission: "agent:read" },
  { method: "post", path: "/api/v3/agents/a-1/license/verify", permission: "license:verify", body: () => ({}) },
  { method: "post", path: "/api/v3/agents/a-1/license/reject", permission: "license:verify", body: () => ({ reason: "Wrong number" }) },
  { method: "put", path: "/api/v3/agents/a-1/license", permission: "agent:onboard", body: () => onboardBody().license },
  { method: "get", path: "/api/v3/listings", permission: "listing:read" },
  { method: "post", path: "/api/v3/listings", permission: "listing:write", body: registerBody },
  { method: "get", path: "/api/v3/listings/l-1", permission: "listing:read" },
  { method: "post", path: "/api/v3/listings/l-1/publish", permission: "listing:write", body: () => ({}) },
  { method: "post", path: "/api/v3/listings/l-1/offers", permission: "listing:write", body: () => ({ buyerName: "Alex Buyer", amount: 500000 }) },
  { method: "post", path: "/api/v3/offers/o-1/accept", permission: "listing:write", body: () => ({}) },
  { method: "post", path: "/api/v3/offers/o-1/reject", permission: "listing:write", body: () => ({}) },
  { method: "get", path: "/api/v3/offers/ready-to-open", permission: "transaction:create" },
  { method: "get", path: "/api/v3/offers/o-1", permission: "transaction:create" },
  { method: "post", path: "/api/v3/transactions/from-offer", permission: "transaction:create", body: () => ({ offerId: "o-1", closingDate: "2027-02-15" }) },
  { method: "get", path: "/api/v3/transactions/t-1/documents", permission: "transaction:read" },
  { method: "get", path: "/api/v3/transactions/t-1/documents/d-1/content", permission: "transaction:read" },
  { method: "post", path: "/api/v3/transactions/t-1/documents?item=loan_approval", permission: "document:upload", body: () => PDF, type: "application/pdf" },
  { method: "post", path: "/api/v3/transactions/t-1/checklist", permission: "checklist:manage", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/documents/d-1/signatures", permission: "checklist:manage", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/signers/s-1/sign", permission: "checklist:manage", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/documents/d-1/review", permission: "compliance:review", body: () => ({ decision: "accepted" }) },
  { method: "post", path: "/api/v3/transactions/t-1/checklist/approve", permission: "compliance:review", body: () => ({}) },
  { method: "get", path: "/api/v3/compliance/files", permission: "compliance:review" },
  { method: "get", path: "/api/v3/transactions/t-1/partner-tasks", permission: "transaction:read" },
  {
    method: "post",
    path: "/api/v3/transactions/t-1/partner-tasks",
    permission: "partner:manage",
    body: () => ({ partnerType: "title", title: "Title search", company: "Lone Star Title", slaHours: 240 }),
  },
  { method: "post", path: "/api/v3/transactions/t-1/partner-tasks/p-1/status", permission: "partner:manage", body: () => ({ status: "done" }) },
  { method: "get", path: "/api/v3/partner-tasks", permission: "partner:read" },
  { method: "get", path: "/api/v3/commission-plans", permission: "commission:read" },
  { method: "post", path: "/api/v3/commission-plans", permission: "commission:plans", body: () => ({ name: "Team 60/40", agentSplitBps: 6000, brokerageFee: 395, referralBps: 2500 }) },
  { method: "get", path: "/api/v3/commissions", permission: "commission:read" },
  { method: "get", path: "/api/v3/transactions/t-1/commission", permission: "commission:read" },
  { method: "post", path: "/api/v3/transactions/t-1/commission", permission: "commission:prepare", body: () => ({ planId: "cp-1", rateBps: 300 }) },
  { method: "post", path: "/api/v3/transactions/t-1/commission/submit", permission: "commission:prepare", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/commission/approve", permission: "commission:approve", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/commission/reject", permission: "commission:approve", body: () => ({ reason: "Wrong plan" }) },
  { method: "post", path: "/api/v3/transactions/t-1/commission/payouts", permission: "commission:prepare", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/commission/payouts/po-1/paid", permission: "commission:prepare", body: () => ({}) },
  { method: "get", path: "/api/v3/transactions/t-1/closing-readiness", permission: "transaction:read" },
];

// One test per role and route, generated from permissions.json: the data is the specification.
describe("permission matrix", () => {
  for (const role of ROLES) {
    for (const route of ROUTES) {
      const allowed = role in (permissions as Record<string, Record<string, string>>)[route.permission]!;
      test(`${role} ${route.method.toUpperCase()} ${route.path} → ${allowed ? "allowed" : "403"}`, async () => {
        const { app } = makeApp();
        const req = request(app)[route.method](route.path).set(await authFor(role));
        if (route.type) req.type(route.type);
        const res = await req.send(route.body?.(role));
        if (allowed) {
          expect(res.status).not.toBe(403);
          expect(res.status).toBeLessThan(400);
        } else {
          expect(res.status).toBe(403);
          expect(res.body.error.code).toBe("forbidden");
        }
      });
    }
  }

  test("a 403 is recorded as denied, under the permission it lacked", async () => {
    const { app, audits } = makeApp();
    await request(app).post("/api/v3/transactions").set(await authFor("finance")).send(createBodyFor("finance"));
    await request(app).post("/api/v3/transactions/t-1/milestones/m-1/complete").set(await authFor("finance")).send({});
    await request(app).post("/api/v3/transactions/t-1/checklist/approve").set(await authFor("coordinator")).send({});
    await request(app).post("/api/v3/transactions/t-1/partner-tasks").set(await authFor("finance")).send({});
    await request(app).get("/api/v3/partner-tasks").set(await authFor("finance"));
    expect(audits()).toEqual([
      expect.objectContaining({ actorId: "u-finance", role: "finance", action: "transaction.create", outcome: "denied", resourceType: "transaction" }),
      expect.objectContaining({ actorId: "u-finance", action: "milestone.complete", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
      expect.objectContaining({ actorId: "u-coordinator", action: "compliance.review", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
      expect.objectContaining({ actorId: "u-finance", action: "partner.manage", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
      expect.objectContaining({ actorId: "u-finance", action: "partner.read", outcome: "denied", resourceType: "partner" }),
    ]);
  });
});

describe("resource scope", () => {
  test("agents call the service with own scope and their email", async () => {
    const { app, clients } = makeApp();
    await request(app).get("/api/v3/transactions").set(await authFor("agent"));
    await request(app).get("/api/v3/transactions/stats").set(await authFor("agent"));
    const [listRc] = clients.transaction.listTransactions.mock.calls[0]!;
    const [statsRc] = clients.transaction.getStats.mock.calls[0]!;
    for (const rc of [listRc, statsRc]) {
      expect(rc).toMatchObject({ userId: "u-agent", role: "agent", scope: "own", email: "agent@brokerflow.example" });
    }
  });

  test("other roles call with all scope", async () => {
    const { app, clients } = makeApp();
    await request(app).get("/api/v3/transactions/t-1").set(await authFor("compliance"));
    expect(clients.transaction.getTransaction.mock.calls[0]![0]).toMatchObject({ role: "compliance", scope: "all" });
  });

  test("an agent must name themselves as an agent on a new transaction", async () => {
    const { app, clients } = makeApp();
    const body = createBodyFor("agent");
    const withoutSelf = { ...body, parties: body.parties.filter((p) => p.role !== "buyer_agent") };
    const res = await request(app).post("/api/v3/transactions").set(await authFor("agent")).send(withoutSelf);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: "validation_failed",
      fields: [{ field: "parties", message: "Add yourself as the buyer's agent or listing agent." }],
    });
    expect(clients.transaction.createTransaction).not.toHaveBeenCalled();

    // Matching is case-insensitive, and the listing agent counts too.
    const asListing = {
      ...withoutSelf,
      parties: [...withoutSelf.parties, { role: "listing_agent", name: "Riley", email: userFor("agent").email.toUpperCase() }],
    };
    const ok = await request(app).post("/api/v3/transactions").set(await authFor("agent")).send(asListing);
    expect(ok.status).toBe(201);
  });

  test("coordinators need not be a party", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/api/v3/transactions").set(await authFor("coordinator")).send(createBodyFor("coordinator"));
    expect(res.status).toBe(201);
  });

  test("GET /me returns the user and their permissions", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/api/v3/me").set(await authFor("agent"));
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual(userFor("agent"));
    expect(res.body.permissions).toEqual({
      "transaction:read": "own",
      "transaction:create": "own",
      "listing:read": "own",
      "listing:write": "own",
      "document:upload": "own",
      "commission:read": "own",
    });
  });
});
