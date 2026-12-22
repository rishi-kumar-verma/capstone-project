import { beforeAll, describe, expect, it } from "@jest/globals";
import type { AuditEntry, ClosingReadiness, Listing, PartnerTask, Transaction } from "@brokerflow/api-contracts";
import { approveFile, assignTask, create, eventually, findInPages, getAs, openSale, postAs, updateTask } from "./client.js";

const readinessOf = async (id: string) => (await getAs<ClosingReadiness>("coordinator", `/transactions/${id}/closing-readiness`)).body;
const complete = (t: Transaction, type: string) =>
  postAs<Transaction>("coordinator", `/transactions/${t.id}/milestones/${t.milestones.find((m) => m.type === type)!.id}/complete`);

/** Completes every milestone but Closing. The template's order respects what each one waits for. */
async function completeTheOthers(t: Transaction) {
  for (const { type } of t.milestones) {
    if (type !== "closing") expect((await complete(t, type)).status).toBe(200);
  }
}

describe("demo step 14: from a listing to a closed sale", () => {
  let transaction: Transaction;
  let listing: Listing;
  let task: PartnerTask;
  const listingStatus = async () => (await getAs<Listing>("coordinator", `/listings/${listing.id}`)).body.status;
  /** Closing is refused with this message, and nothing changes. */
  async function expectRefused(message: string) {
    const res = await complete(transaction, "closing");
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: { code: "conflict", message } });
    expect((await getAs<Transaction>("coordinator", `/transactions/${transaction.id}`)).body.status).toBe("active");
    expect(await listingStatus()).toBe("under_contract");
  }

  beforeAll(async () => {
    ({ listing, transaction } = await openSale());
  });

  it("is refused while other milestones are open", async () => {
    const open = ["Earnest money deposit", "Home inspection", "Appraisal", "Financing approval", "Final walkthrough"];
    expect(await readinessOf(transaction.id)).toEqual({ ready: false, openMilestones: open, documentsApproved: false, openTasks: [], totalTasks: 0 });
    await expectRefused(`milestone dependencies are not complete: ${open.join(", ")}`);
  });

  it("is refused without an approved file and with a partner task open", async () => {
    await completeTheOthers(transaction);
    task = (await assignTask(transaction.id)).body;
    expect(await readinessOf(transaction.id)).toEqual({
      ready: false,
      openMilestones: [],
      documentsApproved: false,
      openTasks: ["Title search (Lone Star Title)"],
      totalTasks: 1,
    });
    await expectRefused("Closing needs the compliance file approved and 1 partner task done: Title search (Lone Star Title).");
  });

  it("is refused with the file approved while the task is open", async () => {
    expect((await approveFile(transaction.id)).state).toBe("approved");
    expect(await readinessOf(transaction.id)).toMatchObject({ ready: false, documentsApproved: true, openTasks: ["Title search (Lone Star Title)"] });
    await expectRefused("Closing needs 1 partner task done: Title search (Lone Star Title).");
  });

  it("closes the sale and marks the listing sold once the task is done", async () => {
    expect((await updateTask(transaction.id, task.id, "done")).status).toBe(200);
    expect(await readinessOf(transaction.id)).toEqual({ ready: true, openMilestones: [], documentsApproved: true, openTasks: [], totalTasks: 1 });

    const closed = await complete(transaction, "closing");
    expect(closed.status).toBe(200);
    expect(closed.body).toMatchObject({ status: "closed", summary: { total: 6, done: 6 } });
    expect(await listingStatus()).toBe("sold");
    const sold = await getAs<{ items: Listing[] }>("coordinator", `/listings?status=sold&q=${encodeURIComponent(listing.property.address)}`);
    expect(sold.body.items.map((l) => l.id)).toEqual([listing.id]);
  });

  it("is final: completing it again changes nothing, and no task can be assigned", async () => {
    const again = await complete(transaction, "closing");
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("closed");
    const late = await assignTask(transaction.id);
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ error: { message: "Tasks can be assigned only while the transaction is active." } });
  });

  it("the milestones and the refusals are in the transaction's Activity, the sale in the listing's audit trail", async () => {
    const sale = await eventually(() =>
      findInPages<AuditEntry>("compliance", "/audit?action=listing.sell", (e) => e.resourceId === listing.id),
    );
    expect(sale).toMatchObject({ source: "property-go", actorId: "u-coordinator", outcome: "success", resourceType: "listing" });
    expect(sale.details).toMatchObject({ offerId: transaction.offerId, address: transaction.propertyAddress, buyer: "Alex Buyer", amount: "$500,000" });

    const { completed, refused, all } = await eventually(async () => {
      const { body } = await getAs<{ items: AuditEntry[] }>("coordinator", `/transactions/${transaction.id}/activity?pageSize=100`);
      const milestones = body.items.filter((e) => e.action === "milestone.complete");
      const completed = milestones.filter((e) => e.outcome === "success");
      const refused = milestones.filter((e) => e.outcome === "failure");
      return completed.length >= 6 && refused.length >= 3 ? { completed, refused, all: body.items } : undefined;
    });
    // Repeating the close added nothing to the six.
    expect(completed.map((e) => e.details.milestone).sort()).toEqual(transaction.milestones.map((m) => m.title).sort());
    expect(refused.map((e) => [e.source, e.details.status])).toEqual(Array(3).fill(["gateway", "409"]));
    expect(all.map((e) => e.action)).not.toContain("listing.sell");
  });
});

describe("a sale typed in, without a listing", () => {
  it("closes with its milestones done and its file approved: no partner task is needed", async () => {
    const transaction = (await create("coordinator")).body as Transaction;
    await completeTheOthers(transaction);
    await approveFile(transaction.id);
    expect(await readinessOf(transaction.id)).toEqual({ ready: true, openMilestones: [], documentsApproved: true, openTasks: [], totalTasks: 0 });
    const closed = await complete(transaction, "closing");
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe("closed");
  });
});
