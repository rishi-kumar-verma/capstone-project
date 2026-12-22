import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { TransactionStats } from "@brokerflow/api-contracts";
import { common, transaction } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, createBodyFor, makeApp } from "./test-helpers.js";

describe("create", () => {
  test("validates, maps to Thrift with the idempotency key, and returns the DTO", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions")
      .set(await authFor("coordinator"))
      .set("Idempotency-Key", "key-123")
      .send(createBodyFor("coordinator"));

    expect(res.status).toBe(201);
    const [rc, req] = clients.transaction.createTransaction.mock.calls[0]!;
    expect(rc).toMatchObject({ requestId: "key-123", userId: "u-coordinator", role: "coordinator", scope: "all" });
    expect(req.parties[0]).toMatchObject({ role: transaction.PartyRole.BUYER, name: "Alex", email: "alex@example.com" });
    expect(req.parties[1]?.role).toBe(transaction.PartyRole.SELLER);
    expect(req.parties[1]?.email).toBeNull(); // Thrift classes use null for an absent optional field
    expect(res.body).toMatchObject({
      id: "t-1",
      status: "active",
      summary: { total: 1, atRisk: 1 },
      parties: [{ role: "buyer", name: "Alex", email: "alex@example.com" }],
      milestones: [{ type: "financing", health: "at_risk", status: "pending", dependsOn: ["appraisal"] }],
    });
    // A successful change is recorded by transaction-go, in the same database transaction.
    expect(audits()).toEqual([]);
  });

  test("rejects malformed bodies before calling the service, with dotted field paths", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions")
      .set(await authFor("coordinator"))
      .send({ ...createBodyFor("coordinator"), parties: [{ role: "landlord", name: "X" }] });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "parties.0.role", message: expect.stringContaining("buyer") }]);
    expect(clients.transaction.createTransaction).not.toHaveBeenCalled();
  });

  test("an over-long idempotency key → 400", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions")
      .set(await authFor("coordinator"))
      .set("Idempotency-Key", "k".repeat(101))
      .send(createBodyFor("coordinator"));
    expect(res.status).toBe(400);
  });

  test("a service failure on a mutation is audited as failure", async () => {
    const { app, clients, audits } = makeApp();
    clients.transaction.createTransaction.mockRejectedValueOnce(new common.Conflict({ message: "request id already used" }));
    const res = await request(app).post("/api/v3/transactions").set(await authFor("coordinator")).send(createBodyFor("coordinator"));
    expect(res.status).toBe(409);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "transaction.create", outcome: "failure", resourceType: "transaction", details: { status: "409" } }),
    ]);
  });
});

describe("read", () => {
  test("lists with filters and paging", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/transactions?status=active&q=harbour&page=2&pageSize=5").set(await authFor("office_manager"));
    expect(res.status).toBe(200);
    const [, filter, page] = clients.transaction.listTransactions.mock.calls[0]!;
    expect(filter).toMatchObject({ status: transaction.TransactionStatus.ACTIVE, query: "harbour" });
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    expect(res.body.page).toEqual({ page: 1, pageSize: 20, total: 1 });
    expect(res.body.items).toHaveLength(1);
  });

  test("a bad filter → 400 with fields", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/transactions?status=weird&pageSize=500").set(await authFor("office_manager"));
    expect(res.status).toBe(400);
    expect(res.body.error.fields.map((f: { field: string }) => f.field).sort()).toEqual(["pageSize", "status"]);
    expect(clients.transaction.listTransactions).not.toHaveBeenCalled();
  });

  test("gets one transaction", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/transactions/t-1").set(await authFor("finance"));
    expect(res.body.id).toBe("t-1");
    expect(clients.transaction.getTransaction.mock.calls[0]![1]).toBe("t-1");
  });

  test("stats use lowercase names and include every key", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/api/v3/transactions/stats").set(await authFor("managing_broker"));
    expect(res.status).toBe(200);
    expect(TransactionStats.parse(res.body)).toEqual({
      byStatus: { active: 2, closed: 1, cancelled: 0 },
      milestonesByHealth: { on_track: 10, at_risk: 2, overdue: 0, complete: 0 },
    });
  });

  test("missing stats keys count as zero", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getStats.mockResolvedValueOnce(new transaction.TransactionStats({ byStatus: {}, milestonesByHealth: {} }));
    const res = await request(app).get("/api/v3/transactions/stats").set(await authFor("admin"));
    expect(res.body.byStatus).toEqual({ active: 0, closed: 0, cancelled: 0 });
  });
});

describe("complete milestone", () => {
  test("passes ids and trimmed evidence", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions/t-1/milestones/m-1/complete")
      .set(await authFor("coordinator"))
      .send({ evidence: "  letter  " });
    expect(res.status).toBe(200);
    expect(clients.transaction.completeMilestone.mock.calls[0]![1]).toMatchObject({ transactionId: "t-1", milestoneId: "m-1", evidence: "letter" });
    expect(audits()).toEqual([]);
  });

  test("a refused completion is recorded against its transaction", async () => {
    const { app, clients, audits } = makeApp();
    clients.transaction.completeMilestone.mockRejectedValueOnce(new common.Conflict({ message: "dependencies open" }));
    const res = await request(app).post("/api/v3/transactions/t-1/milestones/m-1/complete").set(await authFor("coordinator")).send({});
    expect(res.status).toBe(409);
    expect(audits()).toEqual([
      expect.objectContaining({
        action: "milestone.complete",
        outcome: "failure",
        resourceType: "transaction",
        resourceId: "t-1",
        details: { milestoneId: "m-1", status: "409" },
      }),
    ]);
  });

  test("a sale that cannot be checked yet is a 503 naming the service, and recorded", async () => {
    const { app, clients, audits } = makeApp();
    clients.transaction.completeMilestone.mockRejectedValueOnce(new common.Unavailable({ message: "no answer", dependency: "compliance-node" }));
    const res = await request(app).post("/api/v3/transactions/t-1/milestones/m-6/complete").set(await authFor("coordinator")).send({});
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: "service_unavailable", message: "Can't reach compliance-node right now. Try again." });
    expect(audits()).toEqual([expect.objectContaining({ action: "milestone.complete", outcome: "failure", details: { milestoneId: "m-6", status: "503" } })]);
  });

  test("evidence over 2000 characters → 400", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions/t-1/milestones/m-1/complete")
      .set(await authFor("coordinator"))
      .send({ evidence: "x".repeat(2001) });
    expect(res.status).toBe(400);
  });
});

describe("service errors", () => {
  test.each([
    [new common.NotFound({ message: "transaction x not found" }), 404, "not_found"],
    [
      new common.ValidationError({
        message: "transaction is invalid",
        fields: [new common.FieldError({ field: "parties[1].name", message: "is required" })],
      }),
      400,
      "validation_failed",
    ],
    [new common.Conflict({ message: "dependencies open" }), 409, "conflict"],
    [new ThriftCallError("timeout", "slow"), 503, "service_unavailable"],
    [new Error("secret internals"), 500, "internal_error"],
  ])("maps %s to HTTP %i", async (err, status, code) => {
    const { app, clients } = makeApp();
    clients.transaction.getTransaction.mockRejectedValueOnce(err);
    const res = await request(app).get("/api/v3/transactions/t-1").set(await authFor("coordinator")).set("X-Request-Id", "req-42");
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(res.body.requestId).toBe("req-42");
    expect(JSON.stringify(res.body)).not.toContain("secret internals");
    // Service field paths are normalized to the API's dotted form.
    if (status === 400) expect(res.body.error.fields).toEqual([{ field: "parties.1.name", message: "is required" }]);
  });
});
