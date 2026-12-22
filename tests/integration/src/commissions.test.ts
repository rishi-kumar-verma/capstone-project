import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "@jest/globals";
import type { AuditEntry, Commission, CommissionPlan, Transaction } from "@brokerflow/api-contracts";
import { closeSale, eventually, findInPages, gateway, getAs, openSale, postAs, tokenFor } from "./client.js";

// The offer is $500,000 at 300 bps on Standard 70/30 (agent 70%, fee $395, referral 25% of the gross).
// Written out in dollars, with the rounding rules of the spec (each part rounded to the cent, the brokerage takes the rest):
const WITH_REFERRAL = { gross: 15000, referral: 3750, agentNet: 7480, brokerageTotal: 3770 }; // 15000 - 3750 = 11250; 70% = 7875 - 395 = 7480

const base = (id: string) => `/transactions/${id}/commission`;
const read = async (user: string, id: string) => (await getAs<{ commission: Commission | null }>(user, base(id)));
/** A calculation as finance, with its own idempotency key. */
const calculate = async (id: string, body: object) =>
  gateway<Commission>(base(id), { token: await tokenFor("finance"), body, headers: { "Idempotency-Key": randomUUID() } });

describe("demo steps 15-17: commission and payouts", () => {
  let transaction: Transaction;
  let standard: CommissionPlan;

  beforeAll(async () => {
    ({ transaction } = await closeSale());
    const plans = await getAs<{ items: CommissionPlan[] }>("finance", "/commission-plans");
    standard = plans.body.items.find((p) => p.name === "Standard 70/30")!;
  });

  it("finance sees the two seeded plans", async () => {
    const plans = await getAs<{ items: CommissionPlan[] }>("finance", "/commission-plans");
    expect(plans.status).toBe(200);
    expect(plans.body.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Standard 70/30", agentSplitBps: 7000, brokerageFee: 395, referralBps: 2500 }),
        expect.objectContaining({ name: "Senior 80/20", agentSplitBps: 8000, brokerageFee: 295, referralBps: 2500 }),
      ]),
    );
  });

  it("has no commission before one is calculated", async () => {
    const res = await read("finance", transaction.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ commission: null });
  });

  it("refuses to work out a commission on a sale that is still active", async () => {
    const active = (await openSale()).transaction;
    const res = await calculate(active.id, { planId: standard.id, rateBps: 300 });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: { code: "conflict", message: "Commission can be worked out only after the sale closes." } });
  });

  it("finance calculates a draft with a referral payee; the agent reads it, read-only", async () => {
    const res = await calculate(transaction.id, { planId: standard.id, rateBps: 300, referralPayee: "Acme Referrals" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      transactionId: transaction.id,
      status: "draft",
      planName: "Standard 70/30",
      breakdown: { salePrice: 500000, rateBps: 300, referralPayee: "Acme Referrals", ...WITH_REFERRAL },
    });
    expect(res.body.breakdown.referral + res.body.breakdown.agentNet + res.body.breakdown.brokerageTotal).toBeCloseTo(15000, 2);
    expect(res.body.payouts).toEqual([]);

    const own = await read("agent", transaction.id);
    expect(own.status).toBe(200);
    expect(own.body.commission).toMatchObject({ id: res.body.id, status: "draft" });
    expect((await postAs("agent", `${base(transaction.id)}/submit`)).status).toBe(403);
  });

  it("keeps each role to its own part", async () => {
    expect((await postAs("finance", `${base(transaction.id)}/approve`)).status).toBe(403);
    expect((await postAs("finance", `${base(transaction.id)}/reject`, { reason: "No" })).status).toBe(403);
    const brokerCalc = await gateway(base(transaction.id), {
      token: await tokenFor("broker"),
      body: { planId: standard.id, rateBps: 300 },
      headers: { "Idempotency-Key": randomUUID() },
    });
    expect(brokerCalc.status).toBe(403);
    expect((await read("coordinator", transaction.id)).status).toBe(403);
    expect((await getAs("coordinator", "/commissions")).status).toBe(403);
    expect((await getAs("coordinator", "/commission-plans")).status).toBe(403);
  });

  it("is submitted, then rejected with a reason", async () => {
    const submitted = await postAs<Commission>("finance", `${base(transaction.id)}/submit`);
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe("submitted");

    const rejected = await postAs<Commission>("broker", `${base(transaction.id)}/reject`, { reason: "Referral fee is not agreed" });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ status: "rejected", rejectionReason: "Referral fee is not agreed" });
    // A repeat changes nothing.
    expect((await postAs<Commission>("broker", `${base(transaction.id)}/reject`, { reason: "Referral fee is not agreed" })).body.status).toBe("rejected");
  });

  it("is calculated again, with the referral, into a new draft, submitted and approved", async () => {
    const res = await calculate(transaction.id, { planId: standard.id, rateBps: 300, referralPayee: "Acme Referrals" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      status: "draft",
      breakdown: { salePrice: 500000, referralPayee: "Acme Referrals", ...WITH_REFERRAL },
    });

    expect((await postAs<Commission>("finance", `${base(transaction.id)}/submit`)).body.status).toBe("submitted");
    const approved = await postAs<Commission>("broker", `${base(transaction.id)}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ id: res.body.id, status: "approved", decidedBy: expect.any(String) });
    // Repeats change nothing.
    const again = await postAs<Commission>("broker", `${base(transaction.id)}/approve`);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(approved.body);
  });

  it("generates the agent's and the referral's payouts and marks both paid", async () => {
    const generated = await postAs<Commission>("finance", `${base(transaction.id)}/payouts`);
    expect(generated.status).toBe(200);
    expect(generated.body.status).toBe("payouts_generated");
    expect(generated.body.payouts).toHaveLength(2);
    expect(generated.body.payouts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ payeeType: "agent", amount: WITH_REFERRAL.agentNet, status: "generated" }),
        expect.objectContaining({ payeeType: "referral", payee: "Acme Referrals", amount: WITH_REFERRAL.referral, status: "generated" }),
      ]),
    );
    expect((await postAs<Commission>("finance", `${base(transaction.id)}/payouts`)).body.payouts).toHaveLength(2);

    const [first, second] = generated.body.payouts;
    const firstPaid = await postAs<Commission>("finance", `${base(transaction.id)}/payouts/${first!.id}/paid`);
    expect(firstPaid.status).toBe(200);
    expect(firstPaid.body.status).toBe("payouts_generated");
    const paid = await postAs<Commission>("finance", `${base(transaction.id)}/payouts/${second!.id}/paid`);
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe("paid");
    expect(paid.body.payouts).toHaveLength(2);
    for (const payout of paid.body.payouts) expect(payout).toMatchObject({ status: "paid", paidAt: expect.any(String), paidBy: expect.any(String) });
    expect((await postAs<Commission>("finance", `${base(transaction.id)}/payouts/${first!.id}/paid`)).body.status).toBe("paid");
  });

  it("lists the paid commission, and the agent sees only their own", async () => {
    const paid = await eventually(() =>
      findInPages<Commission>("finance", "/commissions?status=paid", (c) => c.transactionId === transaction.id),
    );
    expect(paid).toMatchObject({ status: "paid", propertyAddress: transaction.propertyAddress, breakdown: { agentNet: WITH_REFERRAL.agentNet } });
    expect(await findInPages<Commission>("finance", "/commissions?status=draft", (c) => c.transactionId === transaction.id)).toBeUndefined();
    expect(await findInPages<Commission>("agent", "/commissions", (c) => c.transactionId === transaction.id)).toBeDefined();
    expect((await getAs("finance", "/commissions?status=nonsense")).status).toBe(400);
  });

  it("records each step in the deal's audit trail", async () => {
    const actions = ["commission.calculate", "commission.submit", "commission.reject", "commission.approve", "payout.generate", "payout.pay"];
    for (const action of actions) {
      const entry = await eventually(() =>
        findInPages<AuditEntry>("compliance", `/audit?action=${action}`, (e) => e.resourceId === transaction.id),
      );
      expect(entry).toMatchObject({ source: "commission-node", resourceType: "transaction", outcome: "success" });
    }
  });
});

describe("commission plans", () => {
  it("lets the managing broker add a plan, refuses a duplicate name, and keeps finance out", async () => {
    const name = `Team 60/40 ${randomUUID().slice(0, 8)}`;
    const body = { name, agentSplitBps: 6000, brokerageFee: 250, referralBps: 1000 };
    const add = async (user: string) =>
      gateway<CommissionPlan>("/commission-plans", { token: await tokenFor(user), body, headers: { "Idempotency-Key": randomUUID() } });

    const created = await add("broker");
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject(body);

    const duplicate = await add("broker");
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ error: { message: "A plan with this name already exists." } });

    expect((await add("finance")).status).toBe(403);

    const plans = await getAs<{ items: CommissionPlan[] }>("finance", "/commission-plans");
    expect(plans.body.items.filter((p) => p.name === name)).toHaveLength(1);
  });
});
