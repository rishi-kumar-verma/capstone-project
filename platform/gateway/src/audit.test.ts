import { describe, expect, it } from "@jest/globals";
import type { Context } from "koa";
import { common } from "@brokerflow/contracts";
import { audited, createAudit, type AuditRecord } from "./audit.js";
import type { User } from "./auth/users.js";

// Local users: test-helpers imports the whole app, which is rewired only in Step 7.
const finance: User = { id: "u-finance", username: "finance", name: "Avery Finance", email: "finance@brokerflow.example", role: "finance" };
const coordinator: User = { ...finance, id: "u-coordinator", username: "coordinator", name: "Casey Coordinator", role: "coordinator" };

const ctxFor = (user?: User) => ({ state: { user, requestId: "r-1", correlationId: "c-1" } }) as unknown as Context;

function recorder() {
  const records: AuditRecord[] = [];
  const audit = createAudit((r) => void records.push(r), () => Date.parse("2027-01-05T10:00:00Z"));
  return { records, audit };
}

describe("createAudit", () => {
  it("records the signed-in user, the ids and the time", () => {
    const { records, audit } = recorder();
    audit(ctxFor(finance), { action: "transaction.create", outcome: "denied", resourceType: "transaction" });
    expect(records).toEqual([
      {
        eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        occurredAt: "2027-01-05T10:00:00.000Z",
        source: "gateway",
        actorId: "u-finance",
        role: "finance",
        action: "transaction.create",
        resourceType: "transaction",
        outcome: "denied",
        requestId: "r-1",
        correlationId: "c-1",
      },
    ]);
  });

  it("uses the actor it is given before sign-in, and anonymous otherwise", () => {
    const { records, audit } = recorder();
    audit(ctxFor(), { actor: "u-agent", action: "auth.logout", outcome: "success", resourceType: "session" });
    audit(ctxFor(), { action: "auth.login", outcome: "failure", resourceType: "session", details: { username: "nobody" } });
    expect(records.map((r) => r.actorId)).toEqual(["u-agent", "anonymous"]);
    expect(records[1]!.details).toEqual({ username: "nobody" });
  });
});

describe("audited", () => {
  it("records nothing when the change succeeds: the service records it", async () => {
    const { records, audit } = recorder();
    await audited(ctxFor(coordinator), audit, { action: "transaction.create", resourceType: "transaction" }, async () => {});
    expect(records).toEqual([]);
  });

  it("records a failure with the status it answered, and rethrows", async () => {
    const { records, audit } = recorder();
    const err = new common.NotFound({ message: "transaction t-1 not found" });
    const target = { action: "milestone.complete", resourceType: "transaction", resourceId: "t-1", details: { milestoneId: "m-1" } };
    await expect(
      audited(ctxFor(coordinator), audit, target, async () => {
        throw err;
      }),
    ).rejects.toBe(err);
    expect(records).toEqual([
      expect.objectContaining({ action: "milestone.complete", outcome: "failure", resourceId: "t-1", details: { milestoneId: "m-1", status: "404" } }),
    ]);
  });
});
