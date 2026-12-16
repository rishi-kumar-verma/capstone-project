import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "@jest/globals";
import type { AuditEntry, Transaction } from "@brokerflow/api-contracts";
import { create, gateway, login, newTransaction, tokenFor } from "./client.js";

/** Polls until probe returns a value: the outbox relay delivers within about a second. */
async function eventually<T>(probe: () => Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`not seen within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const today = () => new Date().toISOString().slice(0, 10);

describe("audit trail", () => {
  it("shows creating a transaction and completing a milestone in its activity within 5 s", async () => {
    const created: Transaction = (await create("coordinator", newTransaction())).body;
    const token = await tokenFor("coordinator");
    const first = created.milestones[0]!; // earnest money: no dependencies
    const done = await gateway(`/transactions/${created.id}/milestones/${first.id}/complete`, { token, body: { evidence: "Receipt 42" } });
    expect(done.status).toBe(200);

    const items = await eventually(async () => {
      const res = await gateway<{ items: AuditEntry[] }>(`/transactions/${created.id}/activity`, { token });
      return res.body.items?.length === 2 ? res.body.items : undefined;
    });
    expect(items.map((e) => e.action)).toEqual(["milestone.complete", "transaction.create"]);
    expect(items[0]).toMatchObject({
      source: "transaction-go",
      actorId: "u-coordinator",
      actorName: "Casey Coordinator",
      role: "coordinator",
      outcome: "success",
      resourceType: "transaction",
      resourceId: created.id,
      details: { milestoneId: first.id, milestone: first.title, evidence: "Receipt 42" },
    });
    expect(items[1]!.details).toMatchObject({ address: created.propertyAddress });
  });

  it("answers 404 for another agent's transaction activity", async () => {
    const other: Transaction = (await create("coordinator", newTransaction())).body;
    expect((await gateway(`/transactions/${other.id}/activity`, { token: await tokenFor("agent") })).status).toBe(404);
  });

  it("opens the audit log only to compliance, the managing broker and admin", async () => {
    expect((await gateway("/audit", { token: await tokenFor("coordinator") })).status).toBe(403);
    for (const username of ["compliance", "broker", "admin"]) {
      expect((await gateway("/audit", { token: await tokenFor(username) })).status).toBe(200);
    }
  });

  it("records sign-ins and refused requests", async () => {
    await login("finance");
    const refused = await gateway("/transactions", { token: await tokenFor("finance"), body: newTransaction() });
    expect(refused.status).toBe(403);

    const reader = await tokenFor("compliance");
    const newest = (query: string) =>
      eventually(async () => {
        const res = await gateway<{ items: AuditEntry[] }>(`/audit?actor=u-finance&from=${today()}&${query}`, { token: reader });
        return res.body.items?.[0];
      });
    expect(await newest("action=auth.login&outcome=success")).toMatchObject({ source: "gateway", actorName: "Avery Finance", resourceType: "session" });
    expect(await newest("action=transaction.create&outcome=denied")).toMatchObject({ role: "finance", resourceType: "transaction" });
  });

  // Anyone can send these two, the first without an account. Postgres can't store either event.
  it.each([
    ["a user name with a NUL character", () => gateway("/auth/login", { body: { username: "a\0b", password: "wrong" } }), 401],
    [
      "an id too long for an index",
      async () =>
        gateway(`/transactions/${randomBytes(3000).toString("hex")}/milestones/m/complete`, { token: await tokenFor("finance"), body: {} }),
      403,
    ],
  ])("keeps recording after %s", async (_name, send, status) => {
    expect((await send()).status).toBe(status);
    const username = `nobody-${randomUUID()}`;
    expect((await gateway("/auth/login", { body: { username, password: "wrong" } })).status).toBe(401);

    const reader = await tokenFor("compliance");
    const recorded = await eventually(async () => {
      const res = await gateway<{ items: AuditEntry[] }>(`/audit?action=auth.login&outcome=failure&from=${today()}`, { token: reader });
      return res.body.items?.find((e) => e.details.username === username);
    });
    expect(recorded).toMatchObject({ source: "gateway", actorId: "anonymous" });
  });
});
