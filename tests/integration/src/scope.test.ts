import { beforeAll, describe, expect, it } from "@jest/globals";
import type { Transaction } from "@brokerflow/api-contracts";
import { AGENT_PARTY, create, gateway, newTransaction, tokenFor } from "./client.js";

// Agents read "own" transactions: those naming them as buyer's or listing agent.
describe("agent scope", () => {
  let t1: Transaction;
  let t2: Transaction;
  const marker = `Scope ${Date.now()}`;

  beforeAll(async () => {
    const base = newTransaction();
    t1 = (await create("coordinator", { ...base, propertyAddress: `1 ${marker} St`, parties: [...base.parties, AGENT_PARTY] })).body;
    t2 = (await create("coordinator", { ...base, propertyAddress: `2 ${marker} St` })).body;
    expect(t1.id).toBeDefined();
    expect(t2.id).toBeDefined();
  });

  it("lists only transactions naming the agent", async () => {
    const res = await gateway(`/transactions?q=${encodeURIComponent(marker)}`, { token: await tokenFor("agent") });
    expect(res.status).toBe(200);
    expect(res.body.items.map((t: Transaction) => t.id)).toEqual([t1.id]);
  });

  it("answers 404, not 403, for someone else's transaction", async () => {
    const token = await tokenFor("agent");
    expect((await gateway(`/transactions/${t1.id}`, { token })).status).toBe(200);
    const other = await gateway(`/transactions/${t2.id}`, { token });
    expect(other.status).toBe(404);
  });

  it("other roles see both", async () => {
    const res = await gateway(`/transactions?q=${encodeURIComponent(marker)}`, { token: await tokenFor("finance") });
    expect(res.body.items.map((t: Transaction) => t.id).sort()).toEqual([t1.id, t2.id].sort());
  });

  it("agents may open transactions only with themselves as an agent", async () => {
    const base = newTransaction();
    const own = await create("agent", { ...base, parties: [...base.parties, AGENT_PARTY] });
    expect(own.status).toBe(201);
    const notOwn = await create("agent", newTransaction());
    expect(notOwn.status).toBe(400);
    expect(notOwn.body.error.fields).toEqual([expect.objectContaining({ field: "parties" })]);
  });
});
