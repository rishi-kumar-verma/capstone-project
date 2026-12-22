import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { commission, common } from "@brokerflow/contracts";
import { authFor, makeApp, sampleTransaction } from "./test-helpers.js";

const T = "/api/v3/transactions/t-1/commission";
const calcBody = { planId: "cp-1", rateBps: 300, referralPayee: "Pat Referrer" };

const COMMISSION = {
  id: "c-1",
  transactionId: "t-1",
  propertyAddress: "12 Harbour St",
  agentId: "a-1",
  agentName: "Riley Agent",
  planId: "cp-1",
  planName: "Standard 70/30",
  breakdown: {
    currency: "USD",
    salePrice: 500000,
    rateBps: 300,
    gross: 15000,
    referralPayee: "Pat Referrer",
    referralBps: 2500,
    referral: 3750,
    agentSplitBps: 7000,
    agentShare: 7875,
    brokerageShare: 3375,
    brokerageFee: 395,
    agentNet: 7480,
    brokerageTotal: 3770,
  },
  status: "draft",
  preparedBy: "u-finance",
  preparedAt: "2027-01-10T10:00:00Z",
  payouts: [{ id: "po-1", payeeType: "agent", payee: "Riley Agent", amount: 7480, status: "generated", generatedAt: "2027-01-11T10:00:00Z" }],
};
const PLAN = { id: "cp-1", name: "Standard 70/30", agentSplitBps: 7000, brokerageFee: 395, referralBps: 2500 };

describe("plans", () => {
  test("GET lists them in dollars", async () => {
    const { app, audits } = makeApp();
    const res = await request(app).get("/api/v3/commission-plans").set(await authFor("finance"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [PLAN] });
    expect(audits()).toEqual([]);
  });

  test("POST sends cents, answers 201 and passes the Idempotency-Key as the request id", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/commission-plans")
      .set(await authFor("managing_broker"))
      .set("Idempotency-Key", "key-9")
      .send({ name: " Team 60/40 ", agentSplitBps: 6000, brokerageFee: 395.5, referralBps: 2500 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "cp-2", name: "Team 60/40" });
    const [rc, req] = clients.commission.createPlan.mock.calls[0]!;
    expect(rc.requestId).toBe("key-9");
    expect(req).toEqual(new commission.CreatePlanRequest({ name: "Team 60/40", agentSplitBps: 6000, brokerageFeeMinor: 39_550 as never, referralBps: 2500 }));
  });

  test("a bad body is named in commission-node's words and recorded without an id", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app).post("/api/v3/commission-plans").set(await authFor("managing_broker")).send({ name: "", agentSplitBps: 20000, brokerageFee: -1, referralBps: 6000 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.map((f: { message: string }) => f.message)).toEqual([
      "Enter a plan name of 80 characters or fewer.",
      "Enter an agent split from 0% to 100%.",
      "Enter a fee from $0 to $10,000.",
      "Enter a referral fee from 0% to 50%.",
    ]);
    expect(clients.commission.createPlan).not.toHaveBeenCalled();
    expect(audits()).toEqual([expect.objectContaining({ action: "plan.create", outcome: "failure", resourceType: "commission_plan", details: { status: "400" } })]);
    expect(audits()[0]!.resourceId).toBeUndefined();
  });

  test("a duplicate name is a 409 with the service's words, recorded without the name", async () => {
    const { app, clients, audits } = makeApp();
    clients.commission.createPlan.mockRejectedValueOnce(new common.Conflict({ message: "A plan with this name exists." }));
    const res = await request(app).post("/api/v3/commission-plans").set(await authFor("managing_broker")).send({ name: "Secret Name", agentSplitBps: 6000, brokerageFee: 395, referralBps: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: "conflict", message: "A plan with this name exists." });
    expect(JSON.stringify(audits())).not.toContain("Secret Name");
  });
});

describe("the commission list", () => {
  test("GET maps the filter and the page and answers dollars", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/commissions?status=submitted&page=2&pageSize=50").set(await authFor("agent"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [COMMISSION], page: { page: 1, pageSize: 20, total: 1 } });
    const [rc, filter, page] = clients.commission.listCommissions.mock.calls[0]!;
    expect(rc).toMatchObject({ role: "agent", scope: "own" });
    expect(filter).toEqual(new commission.CommissionFilter({ status: commission.CommissionStatus.SUBMITTED }));
    expect(page).toMatchObject({ page: 2, pageSize: 50 });
  });

  test("a bad status is a 400", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/v3/commissions?status=open").set(await authFor("finance"))).status).toBe(400);
  });
});

describe("a transaction's commission", () => {
  test("GET reads the transaction first, then the commission by the transaction's own id", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/transactions/T-1/commission").set(await authFor("agent"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ commission: COMMISSION });
    expect(clients.transaction.getTransaction.mock.calls[0]).toEqual([expect.objectContaining({ scope: "own" }), "T-1"]);
    expect(clients.commission.getCommission.mock.calls[0]).toEqual([expect.anything(), sampleTransaction().id]);
  });

  test("none yet is null", async () => {
    const { app, clients } = makeApp();
    clients.commission.getCommission.mockResolvedValueOnce(new commission.CommissionView({}));
    const res = await request(app).get(T).set(await authFor("finance"));
    expect(res.body).toEqual({ commission: null });
  });

  test("a transaction outside the caller's scope is a 404 and commission-node is not asked", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getTransaction.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-9 not found" }));
    const res = await request(app).get("/api/v3/transactions/t-9/commission").set(await authFor("agent"));
    expect(res.status).toBe(404);
    expect(clients.commission.getCommission).not.toHaveBeenCalled();
  });
});

describe("calculating", () => {
  const post = async (app: ReturnType<typeof makeApp>["app"], body: object = calcBody, headers: Record<string, string> = {}) =>
    request(app).post(T).set(await authFor("finance")).set(headers).send(body);

  test("answers 201 with the commission and passes the Idempotency-Key as the request id", async () => {
    const { app, clients, audits } = makeApp();
    const res = await post(app, { ...calcBody, referralPayee: "  " }, { "Idempotency-Key": "key-1" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(COMMISSION);
    const [rc, req] = clients.commission.calculate.mock.calls[0]!;
    expect(rc.requestId).toBe("key-1");
    expect(req.transactionId).toBe("t-1");
    expect(req.planId).toBe("cp-1");
    expect(req.rateBps).toBe(300);
    expect(req.referralPayee ?? undefined).toBeUndefined();
    expect(audits()).toEqual([]);
  });

  test("a bad body is named and recorded", async () => {
    const { app, clients, audits } = makeApp();
    const res = await post(app, { planId: "", rateBps: 5000 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([
      { field: "planId", message: "Choose a commission plan." },
      { field: "rateBps", message: "Enter a rate from 0.01% to 10%." },
    ]);
    expect(clients.commission.calculate).not.toHaveBeenCalled();
    expect(audits()).toEqual([expect.objectContaining({ action: "commission.calculate", outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { status: "400" } })]);
  });

  test.each([
    [new common.Conflict({ message: "This transaction already has a commission." }), 409, "This transaction already has a commission."],
    [new common.NotFound({ message: "transaction t-1 not found" }), 404, "transaction t-1 not found"],
    [new common.Unavailable({ message: "no answer", dependency: "property-go" }), 503, "Can't reach property-go right now. Try again."],
  ])("a refusal (%s) is recorded without the typed text", async (err, status, message) => {
    const { app, clients, audits } = makeApp();
    clients.commission.calculate.mockRejectedValueOnce(err);
    const res = await post(app);
    expect(res.status).toBe(status);
    expect(res.body.error.message).toBe(message);
    expect(audits()).toEqual([expect.objectContaining({ action: "commission.calculate", outcome: "failure", resourceId: "t-1", details: { status: String(status) } })]);
    expect(JSON.stringify(audits())).not.toContain("Pat Referrer");
  });

  test("the service's validation answer keeps its fields", async () => {
    const { app, clients } = makeApp();
    clients.commission.calculate.mockRejectedValueOnce(
      new common.ValidationError({ message: "invalid", fields: [new common.FieldError({ field: "referralPayee", message: "This plan has no referral fee." })] }),
    );
    const res = await post(app);
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "referralPayee", message: "This plan has no referral fee." }]);
  });
});

describe("the steps", () => {
  const act = async (role: "finance" | "managing_broker", path: string, body: object = {}) =>
    request(makeAppRef.app).post(`${T}${path}`).set(await authFor(role)).send(body);
  let makeAppRef: ReturnType<typeof makeApp>;

  test.each([
    ["finance", "/submit", "submit", "submitted", "commission.submit"],
    ["managing_broker", "/approve", "approve", "approved", "commission.approve"],
    ["finance", "/payouts", "generatePayouts", "payouts_generated", "payout.generate"],
  ] as const)("%s %s calls %s and answers the commission", async (role, path, call, status, action) => {
    makeAppRef = makeApp();
    const res = await act(role, path);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: "c-1", status });
    expect((makeAppRef.clients.commission[call] as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![1]).toBe("t-1");
    expect(makeAppRef.audits()).toEqual([]);
    (makeAppRef.clients.commission[call] as unknown as { mockRejectedValueOnce(e: unknown): void }).mockRejectedValueOnce(new common.Conflict({ message: "Not now." }));
    const failed = await act(role, path);
    expect(failed.status).toBe(409);
    expect(failed.body.error.message).toBe("Not now.");
    expect(makeAppRef.audits()).toEqual([expect.objectContaining({ action, outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { status: "409" } })]);
  });

  test("reject sends the trimmed reason, and a failure is recorded without it", async () => {
    makeAppRef = makeApp();
    const res = await act("managing_broker", "/reject", { reason: " Wrong plan chosen " });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("rejected");
    expect(makeAppRef.clients.commission.reject.mock.calls[0]![1]).toBe("t-1");
    expect(makeAppRef.clients.commission.reject.mock.calls[0]![2]).toBe("Wrong plan chosen");
    makeAppRef.clients.commission.reject.mockRejectedValueOnce(new common.Conflict({ message: "You prepared this commission, so you cannot decide it." }));
    await act("managing_broker", "/reject", { reason: "Private reason" });
    expect(makeAppRef.audits()).toEqual([expect.objectContaining({ action: "commission.reject", outcome: "failure", details: { status: "409" } })]);
    expect(JSON.stringify(makeAppRef.audits())).not.toContain("Private");
  });

  test("reject without a reason is a 400 and recorded", async () => {
    makeAppRef = makeApp();
    const res = await act("managing_broker", "/reject", { reason: " " });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "reason", message: "Say why the commission is rejected, in 500 characters or fewer." }]);
    expect(makeAppRef.clients.commission.reject).not.toHaveBeenCalled();
    expect(makeAppRef.audits()).toHaveLength(1);
  });

  test("marking a payout paid sends the ids and records the payout id on failure", async () => {
    makeAppRef = makeApp();
    const res = await act("finance", "/payouts/po-1/paid");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("paid");
    expect(makeAppRef.clients.commission.markPaid.mock.calls[0]!.slice(1)).toEqual(["t-1", "po-1"]);
    makeAppRef.clients.commission.markPaid.mockRejectedValueOnce(new common.NotFound({ message: "payout po-1 not found" }));
    const failed = await act("finance", "/payouts/po-1/paid");
    expect(failed.status).toBe(404);
    expect(makeAppRef.audits()).toEqual([expect.objectContaining({ action: "payout.pay", outcome: "failure", resourceId: "t-1", details: { payoutId: "po-1", status: "404" } })]);
  });
});

describe("who may", () => {
  test.each([
    ["agent", "post", T, "commission.prepare", { planId: "cp-1", rateBps: 300 }],
    ["managing_broker", "post", T, "commission.prepare", { planId: "cp-1", rateBps: 300 }],
    ["finance", "post", `${T}/approve`, "commission.approve", {}],
    ["finance", "post", `${T}/reject`, "commission.approve", { reason: "x" }],
    ["finance", "post", "/api/v3/commission-plans", "commission.plans", {}],
    ["coordinator", "get", T, "commission.read", undefined],
    ["coordinator", "get", "/api/v3/commissions", "commission.read", undefined],
    ["agent", "post", `${T}/payouts/po-1/paid`, "commission.prepare", {}],
  ] as const)("%s cannot %s %s: 403, recorded as %s", async (role, method, path, action, body) => {
    const { app, clients, audits } = makeApp();
    const req = request(app)[method](path).set(await authFor(role));
    const res = await (body ? req.send(body) : req);
    expect(res.status).toBe(403);
    expect(audits()).toEqual([expect.objectContaining({ action, outcome: "denied" })]);
    for (const call of Object.values(clients.commission)) expect(call).not.toHaveBeenCalled();
  });
});
