import { randomUUID } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import type { Transaction } from "@brokerflow/api-contracts";
import { create, gateway, newTransaction, tokenFor } from "./client.js";

const milestone = (t: Transaction, type: string) => t.milestones.find((m) => m.type === type)!;

describe("transactions through the gateway", () => {
  it("creates a transaction with its six-milestone timeline", async () => {
    const res = await create("coordinator");
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("active");
    expect(res.body.milestones.map((m: { type: string }) => m.type)).toEqual([
      "earnest_money",
      "inspection",
      "appraisal",
      "financing",
      "final_walkthrough",
      "closing",
    ]);
  });

  it("replays a create with the same Idempotency-Key instead of creating twice", async () => {
    const key = randomUUID();
    const body = newTransaction();
    const first = await create("coordinator", body, key);
    const second = await create("coordinator", body, key);
    expect(first.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    const list = await gateway(`/transactions?q=${encodeURIComponent(body.propertyAddress)}`, { token: await tokenFor("coordinator") });
    expect(list.body.page.total).toBe(1);
  });

  it("reports schema problems as field errors", async () => {
    const body = newTransaction({ closingDate: "2020-01-01", parties: [] });
    const res = await create("coordinator", body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_failed");
    expect(res.body.error.fields.map((f: { field: string }) => f.field).sort()).toEqual(["closingDate", "parties"]);
  });

  it("completes milestones in order: closing early is a conflict", async () => {
    const created: Transaction = (await create("coordinator")).body;
    const token = await tokenFor("coordinator");
    const early = await gateway(`/transactions/${created.id}/milestones/${milestone(created, "closing").id}/complete`, { token, body: {} });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("conflict");

    const done = await gateway(`/transactions/${created.id}/milestones/${milestone(created, "earnest_money").id}/complete`, {
      token,
      body: { evidence: "Receipt #1" },
    });
    expect(done.status).toBe(200);
    expect(milestone(done.body, "earnest_money")).toMatchObject({ status: "done", health: "complete", evidence: "Receipt #1" });
    expect(done.body.summary.done).toBe(1);
  });

  it("stats count a new transaction", async () => {
    const token = await tokenFor("coordinator");
    const before = (await gateway("/transactions/stats", { token })).body;
    await create("coordinator");
    const after = (await gateway("/transactions/stats", { token })).body;
    expect(after.byStatus.active).toBe(before.byStatus.active + 1);
    expect(Object.keys(after.milestonesByHealth).sort()).toEqual(["at_risk", "complete", "on_track", "overdue"]);
  });

  it("system health covers the six services", async () => {
    const res = await gateway("/system/health", { token: await tokenFor("admin") });
    expect(res.status).toBe(200);
    expect(res.body.services.map((s: { name: string }) => s.name).sort()).toEqual([
      "backoffice-go",
      "commission-node",
      "compliance-node",
      "partner-python",
      "property-go",
      "transaction-go",
    ]);
    for (const service of res.body.services) expect(service.state).toBe("ok");
  });
});
