import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "@jest/globals";
import type { AuditEntry, ClosingReadiness, PartnerTask, PartnerTaskList, PartnerTaskPage, Transaction } from "@brokerflow/api-contracts";
import { AGENT_PARTY, assignTask, create, eventually, findInPages, getAs, newTransaction, updateTask } from "./client.js";

/** A transaction with a buyer and a seller, and with Riley as the buyer's agent if asked. */
async function openTransaction(withAgent = false): Promise<Transaction> {
  const base = newTransaction();
  const res = await create("coordinator", withAgent ? { ...base, parties: [...base.parties, AGENT_PARTY] } : base);
  expect(res.status).toBe(201);
  return res.body as Transaction;
}

const tasksOf = async (id: string) => (await getAs<PartnerTaskList>("coordinator", `/transactions/${id}/partner-tasks`)).body.items;
const statuses = (task: PartnerTask) => task.history.map((change) => change.status);

describe("demo step 9: a task for an outside partner, from assigned to done", () => {
  let transaction: Transaction;
  let task: PartnerTask;

  beforeAll(async () => {
    transaction = await openTransaction();
  });

  it("the coordinator assigns a task, with the time allowed counted from now", async () => {
    expect(await tasksOf(transaction.id)).toEqual([]);
    const res = await assignTask(transaction.id, { title: "  Title search ", company: " Lone Star Title " });
    expect(res.status).toBe(201);
    task = res.body;
    expect(task).toMatchObject({
      transactionId: transaction.id,
      address: transaction.propertyAddress,
      partnerType: "title",
      title: "Title search",
      company: "Lone Star Title",
      slaHours: 240,
      status: "assigned",
      health: "on_track",
      history: [{ status: "assigned", recordedBy: "u-coordinator" }],
    });
    expect(Date.parse(task.dueAt) - Date.parse(task.createdAt)).toBe(240 * 3600 * 1000);
    expect(await tasksOf(transaction.id)).toEqual([task]);
  });

  it("blocked and escalated need a note, and the newest change comes first", async () => {
    for (const status of ["blocked", "escalated"]) {
      const refused = await updateTask(transaction.id, task.id, status, "  ");
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({ error: { code: "validation_failed", fields: [{ field: "note", message: "Say why in a note." }] } });
    }
    const started = await updateTask(transaction.id, task.id, "in_progress");
    expect(started.status).toBe(200);
    expect(started.body.history[0]).not.toHaveProperty("note");
    await updateTask(transaction.id, task.id, "blocked", " Waiting for the survey ");
    const escalated = await updateTask(transaction.id, task.id, "escalated", "No answer for a week");
    expect(escalated.body).toMatchObject({
      status: "escalated",
      history: [
        { status: "escalated", note: "No answer for a week", recordedBy: "u-coordinator" },
        { status: "blocked", note: "Waiting for the survey" },
        { status: "in_progress" },
        { status: "assigned" },
      ],
    });
  });

  it("the same status again needs a note", async () => {
    await updateTask(transaction.id, task.id, "in_progress");
    const repeated = await updateTask(transaction.id, task.id, "in_progress");
    expect(repeated.status).toBe(409);
    expect(repeated.body).toMatchObject({ error: { code: "conflict", message: "The task already has this status." } });
    const noted = await updateTask(transaction.id, task.id, "in_progress", "The survey arrived");
    expect(noted.status).toBe(200);
    expect(statuses(noted.body)).toEqual(["in_progress", "in_progress", "escalated", "blocked", "in_progress", "assigned"]);
  });

  it("done is final", async () => {
    const done = await updateTask(transaction.id, task.id, "done");
    expect(done.body).toMatchObject({ status: "done", health: "complete" });
    for (const [status, note] of [["done"], ["in_progress"], ["blocked", "Not finished after all"]] as const) {
      const refused = await updateTask(transaction.id, task.id, status, note);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ error: { message: "This task is already done." } });
    }
    expect(await tasksOf(transaction.id)).toEqual([done.body]);
  });

  it("every change is in the transaction's Activity, newest first", async () => {
    const events = await eventually(async () => {
      const { body } = await getAs<{ items: AuditEntry[] }>("coordinator", `/transactions/${transaction.id}/activity?pageSize=100`);
      const found = body.items.filter((e) => e.source === "partner-python");
      return found.length >= 7 ? found : undefined;
    });
    expect(events.map((e) => [e.action, e.details.status, e.details.note])).toEqual([
      ["partner.update", "Done", undefined],
      ["partner.update", "In progress", "The survey arrived"],
      ["partner.update", "In progress", undefined],
      ["partner.update", "Escalated", "No answer for a week"],
      ["partner.update", "Blocked", "Waiting for the survey"],
      ["partner.update", "In progress", undefined],
      ["partner.assign", undefined, undefined],
    ]);
    expect(events[6]).toMatchObject({
      actorId: "u-coordinator",
      actorName: "Casey Coordinator",
      role: "coordinator",
      outcome: "success",
      resourceType: "transaction",
      resourceId: transaction.id,
    });
    expect(events[6]!.details).toEqual({ partner: "Title", task: "Title search", company: "Lone Star Title", due: task.dueAt });
    expect(events[4]!.details).toEqual({ partner: "Title", task: "Title search", status: "Blocked", note: "Waiting for the survey" });
  });
});

describe("what assigning needs", () => {
  it("names every wrong field", async () => {
    const { id } = await openTransaction();
    const res = await assignTask(id, { partnerType: "notary", title: " ", company: "", slaHours: 2161 });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: {
        code: "validation_failed",
        fields: [
          { field: "partnerType", message: "Choose a partner type." },
          { field: "title", message: "Enter what the partner should do." },
          { field: "company", message: "Enter the partner's company." },
          { field: "slaHours", message: "Use a whole number of hours from 1 to 2,160." },
        ],
      },
    });
    expect(await tasksOf(id)).toEqual([]);
  });

  it("an Idempotency-Key assigns one task, on one transaction", async () => {
    const { id } = await openTransaction();
    const key = randomUUID();
    const first = await assignTask(id, {}, key);
    const again = await assignTask(id, {}, key);
    expect(first.status).toBe(201);
    expect(again.body).toEqual(first.body);
    expect(await tasksOf(id)).toEqual([first.body]);

    const other = await openTransaction();
    const elsewhere = await assignTask(other.id, {}, key);
    expect(elsewhere.status).toBe(409);
    expect(elsewhere.body).toMatchObject({ error: { message: "request id already used" } });
    expect(await tasksOf(other.id)).toEqual([]);
  });

  it("a task is reached only through its own transaction", async () => {
    const { id } = await openTransaction();
    const other = await openTransaction();
    const task = (await assignTask(id)).body;
    const res = await updateTask(other.id, task.id, "done");
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: { code: "not_found", message: "task not found" } });
    expect((await assignTask(randomUUID())).status).toBe(404);
  });
});

describe("the open tasks of every transaction", () => {
  /** The task as the list shows it. Tries again when it is missing: another test finishing a task moves the rows between two pages. */
  const listed = (id: string, query = "") => eventually(() => findInPages<PartnerTask>("coordinator", `/partner-tasks${query}`, (t) => t.id === id));
  /** For a task that must not be in the list. */
  const notListed = async (id: string, query = "") =>
    expect(await findInPages<PartnerTask>("coordinator", `/partner-tasks${query}`, (t) => t.id === id)).toBeUndefined();

  it("finds a task by its partner and health until it is done", async () => {
    const { id } = await openTransaction();
    const soon = (await assignTask(id, { partnerType: "escrow", title: "Open escrow", company: "Harbour Escrow", slaHours: 2 })).body;
    const later = (await assignTask(id, { partnerType: "inspection", title: "Home inspection", company: "Hill Inspections", slaHours: 48 })).body;
    expect([soon.health, later.health]).toEqual(["due_soon", "on_track"]);

    expect(await listed(soon.id)).toEqual(soon);
    expect(await listed(later.id)).toEqual(later);
    await listed(soon.id, "?partnerType=escrow&health=due_soon");
    await listed(later.id, "?partnerType=inspection&health=on_track");
    await notListed(soon.id, "?partnerType=inspection");
    await notListed(soon.id, "?health=on_track");
    await notListed(later.id, "?health=overdue");

    for (const task of [soon, later]) {
      expect((await updateTask(id, task.id, "done")).status).toBe(200);
      await notListed(task.id);
    }
  });

  it("answers only what the filters ask for, soonest due first", async () => {
    const { id } = await openTransaction();
    const tasks: PartnerTask[] = [];
    try {
      for (const slaHours of [20, 10]) {
        const res = await assignTask(id, { partnerType: "escrow", slaHours });
        expect(res.status).toBe(201);
        tasks.push(res.body);
      }
      const [later, sooner] = tasks as [PartnerTask, PartnerTask];

      // Every page, to find both tasks; each page only what the filters ask for, soonest due first.
      const query = "/partner-tasks?partnerType=escrow&health=due_soon";
      const positions = await eventually(async () => {
        const seen: string[] = [];
        await findInPages<PartnerTask>("coordinator", query, (t) => {
          expect(t).toMatchObject({ partnerType: "escrow", health: "due_soon" });
          seen.push(t.id);
          return false;
        });
        const found = [seen.indexOf(sooner.id), seen.indexOf(later.id)];
        return found.every((i) => i >= 0) ? found : undefined;
      });
      expect(positions[0]).toBeLessThan(positions[1]!);
      expect(Date.parse(sooner.dueAt)).toBeLessThan(Date.parse(later.dueAt));
      const { body } = await getAs<PartnerTaskPage>("coordinator", `${query}&pageSize=100`);
      const due = body.items.map((t) => Date.parse(t.dueAt));
      expect(due).toEqual([...due].sort((x, y) => x - y));
    } finally {
      for (const task of tasks) await updateTask(id, task.id, "done");
    }
  });

  it("refuses a filter that doesn't exist", async () => {
    for (const query of ["partnerType=notary", "health=complete"]) {
      expect((await getAs("coordinator", `/partner-tasks?${query}`)).status).toBe(400);
    }
  });
});

describe("whose tasks", () => {
  it("an agent sees the tasks and the closing readiness of their own transactions only", async () => {
    const own = await openTransaction(true);
    const other = await openTransaction();
    const task = (await assignTask(own.id)).body;
    await assignTask(other.id);

    expect((await getAs<PartnerTaskList>("agent", `/transactions/${own.id}/partner-tasks`)).body.items).toEqual([task]);
    const readiness = await getAs<ClosingReadiness>("agent", `/transactions/${own.id}/closing-readiness`);
    expect(readiness.body.openTasks).toEqual(["Title search (Lone Star Title)"]);
    for (const path of ["partner-tasks", "closing-readiness"]) {
      expect((await getAs("agent", `/transactions/${other.id}/${path}`)).status).toBe(404);
    }
  });
});
