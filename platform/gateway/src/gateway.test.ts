import request from "supertest";
import { describe, expect, it } from "vitest";
import { common, transaction } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { makeApp, PASSWORD } from "./test-helpers.js";
import { assignVariant } from "./middleware/experiments.js";

async function login(app: ReturnType<typeof makeApp>["app"], username: string) {
  const res = await request(app).post("/api/v3/auth/login").send({ username, password: PASSWORD });
  expect(res.status).toBe(200);
  return `Bearer ${res.body.token}`;
}

const validTransaction = {
  propertyAddress: "12 Harbour St",
  office: "Downtown",
  acceptedDate: "2027-01-04",
  closingDate: "2027-02-15",
  parties: [
    { role: "buyer", name: "Alex", email: "alex@example.com" },
    { role: "seller", name: "Sam" },
  ],
};

describe("auth", () => {
  it("logs in a demo user and returns a token and profile", async () => {
    const { app } = makeApp();
    const res = await request(app).post("/api/v3/auth/login").send({ username: "finance", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: "u-finance", username: "finance", name: "Avery Finance", role: "finance" });
    expect(res.body.token).toMatch(/^ey/);

    const me = await request(app).get("/api/v3/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.body.user.role).toBe("finance");
  });

  it.each([
    [{ username: "finance", password: "wrong" }, 401],
    [{ username: "nobody", password: PASSWORD }, 401],
    [{ username: "finance" }, 400],
  ])("rejects bad credentials %j", async (body, status) => {
    const { app } = makeApp();
    const res = await request(app).post("/api/v3/auth/login").send(body);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBeTypeOf("string");
  });

  it("requires a valid bearer token", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/v3/transactions")).status).toBe(401);
    expect((await request(app).get("/api/v3/transactions").set("Authorization", "Bearer nope")).status).toBe(401);
  });

  it("forbids roles without permission", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions")
      .set("Authorization", await login(app, "finance"))
      .send(validTransaction);
    expect(res.status).toBe(403);
    expect(clients.transaction.createTransaction).not.toHaveBeenCalled();
  });
});

describe("transactions", () => {
  it("creates a transaction, mapping JSON to Thrift and back", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions")
      .set("Authorization", await login(app, "coordinator"))
      .set("Idempotency-Key", "key-123")
      .send(validTransaction);

    expect(res.status).toBe(201);
    const [rc, req] = clients.transaction.createTransaction.mock.calls[0]!;
    expect(rc).toMatchObject({ requestId: "key-123", userId: "u-coordinator", role: "coordinator" });
    expect(req.parties[0]).toMatchObject({ role: transaction.PartyRole.BUYER, name: "Alex", email: "alex@example.com" });
    expect(req.parties[1].role).toBe(transaction.PartyRole.SELLER);
    expect(res.body).toMatchObject({
      id: "d-1",
      status: "active",
      summary: { total: 1, atRisk: 1 },
      parties: [{ role: "buyer", name: "Alex", email: "alex@example.com" }],
      milestones: [{ type: "financing", health: "at_risk", status: "pending", dependsOn: ["appraisal"] }],
    });
  });

  it("rejects malformed bodies before calling the service", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions")
      .set("Authorization", await login(app, "coordinator"))
      .send({ ...validTransaction, parties: [{ role: "landlord", name: "X" }] });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "parties[0].role", message: expect.stringContaining("buyer") }]);
    expect(clients.transaction.createTransaction).not.toHaveBeenCalled();
  });

  it("lists transactions with filters and paging", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .get("/api/v3/transactions?status=active&q=harbour&page=2&pageSize=5")
      .set("Authorization", await login(app, "office"));
    expect(res.status).toBe(200);
    const [, filter, page] = clients.transaction.listTransactions.mock.calls[0]!;
    expect(filter).toMatchObject({ status: transaction.TransactionStatus.ACTIVE, query: "harbour" });
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    expect(res.body.page).toEqual({ page: 1, pageSize: 20, total: 1 });
    expect(res.body.items).toHaveLength(1);

    const bad = await request(app).get("/api/v3/transactions?status=weird").set("Authorization", await login(app, "office"));
    expect(bad.status).toBe(400);
  });

  it("gets a transaction and completes a milestone", async () => {
    const { app, clients } = makeApp();
    const auth = await login(app, "coordinator");
    expect((await request(app).get("/api/v3/transactions/d-1").set("Authorization", auth)).body.id).toBe("d-1");
    const res = await request(app)
      .post("/api/v3/transactions/d-1/milestones/m-1/complete")
      .set("Authorization", auth)
      .send({ evidence: "letter" });
    expect(res.status).toBe(200);
    expect(clients.transaction.completeMilestone.mock.calls[0]![1]).toMatchObject({
      transactionId: "d-1",
      milestoneId: "m-1",
      evidence: "letter",
    });
  });

  it.each([
    [new common.NotFound({ message: "transaction x not found" }), 404, "not_found"],
    [
      new common.ValidationError({
        message: "transaction is invalid",
        fields: [new common.FieldError({ field: "office", message: "is required" })],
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
    const res = await request(app)
      .get("/api/v3/transactions/d-1")
      .set("Authorization", await login(app, "coordinator"))
      .set("X-Request-Id", "req-42");
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(res.body.requestId).toBe("req-42");
    expect(JSON.stringify(res.body)).not.toContain("secret internals");
    if (status === 400) expect(res.body.error.fields).toEqual([{ field: "office", message: "is required" }]);
  });
});

describe("edge concerns", () => {
  it("echoes request ids and assigns experiments", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .get("/api/v3/me")
      .set("Authorization", await login(app, "coordinator"))
      .set("X-Request-Id", "abc");
    expect(res.headers["x-request-id"]).toBe("abc");
    const expected = assignVariant("u-coordinator", { name: "timeline-layout", variants: ["control", "compact"] });
    expect(res.headers["x-experiments"]).toBe(`timeline-layout=${expected}`);
    expect(res.body.experiments).toEqual({ "timeline-layout": expected });
  });

  it("assigns variants deterministically", () => {
    const exp = { name: "x", variants: ["a", "b"] };
    expect(assignVariant("u1", exp)).toBe(assignVariant("u1", exp));
  });

  it("reports service health and marks failures as down", async () => {
    const { app, clients } = makeApp();
    (clients.health as ReturnType<typeof import("vitest").vi.fn>).mockImplementation(async (name: string) => {
      if (name === "partner-python") throw new ThriftCallError("transport", "refused");
      return new common.HealthStatus({ service: name, version: "1.0", state: common.HealthState.OK, checks: {} });
    });
    const res = await request(app).get("/api/v3/system/health").set("Authorization", await login(app, "office"));
    expect(res.status).toBe(200);
    expect(res.body.services).toHaveLength(5);
    expect(res.body.services.find((s: { name: string }) => s.name === "partner-python")).toMatchObject({
      state: "down",
    });
    expect(res.body.services.find((s: { name: string }) => s.name === "transaction-go")).toMatchObject({
      state: "ok",
      version: "1.0",
    });
  });

  it("serves probes and JSON 404s", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/healthz")).status).toBe(200);
    expect((await request(app).get("/readyz")).status).toBe(200);
    const res = await request(app).get("/api/v3/nope").set("Authorization", await login(app, "office"));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});
