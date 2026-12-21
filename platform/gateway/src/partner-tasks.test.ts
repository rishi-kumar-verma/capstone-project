import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, partner, transaction } from "@brokerflow/contracts";
import { authFor, makeApp, sampleTransaction } from "./test-helpers.js";

const TASKS = "/api/v3/transactions/t-1/partner-tasks";
const assignBody = { partnerType: "title", title: "Title search and commitment", company: "Lone Star Title", slaHours: 240 };

const TASK = {
  id: "p-1",
  transactionId: "t-1",
  address: "12 Harbour St",
  partnerType: "title",
  title: "Title search and commitment",
  company: "Lone Star Title",
  slaHours: 240,
  dueAt: "2027-01-15T10:00:00Z",
  status: "blocked",
  health: "due_soon",
  createdAt: "2027-01-05T10:00:00Z",
  history: [
    { status: "blocked", note: "Waiting for the county", recordedBy: "u-coordinator", recordedAt: "2027-01-06T10:00:00Z" },
    { status: "assigned", recordedBy: "u-coordinator", recordedAt: "2027-01-05T10:00:00Z" },
  ],
};

describe("a transaction's tasks", () => {
  test("GET reads the transaction under the caller's scope, then lists its tasks by the transaction's own id", async () => {
    const { app, clients, audits } = makeApp();
    // The service answers with the id as it stores it; the address may spell it differently.
    const res = await request(app).get("/api/v3/transactions/T-1/partner-tasks").set(await authFor("agent"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [TASK] });
    expect(clients.transaction.getTransaction.mock.calls[0]).toEqual([expect.objectContaining({ userId: "u-agent", scope: "own" }), "T-1"]);
    expect(clients.partner.listTasks.mock.calls[0]).toEqual([expect.anything(), sampleTransaction().id]);
    expect(audits()).toEqual([]);
  });

  test("an agent outside the transaction is stopped before partner-python is asked", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getTransaction.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-9 not found" }));
    const res = await request(app).get("/api/v3/transactions/t-9/partner-tasks").set(await authFor("agent"));
    expect(res.status).toBe(404);
    expect(clients.partner.listTasks).not.toHaveBeenCalled();
  });

  test("a transaction without tasks has an empty list", async () => {
    const { app, clients } = makeApp();
    clients.partner.listTasks.mockResolvedValueOnce([]);
    const res = await request(app).get(TASKS).set(await authFor("office_manager"));
    expect(res.body).toEqual({ items: [] });
  });

  test("a partner-python that is down is a 503", async () => {
    const { app, clients } = makeApp();
    clients.partner.listTasks.mockRejectedValueOnce(new common.Unavailable({ message: "no answer", dependency: "partner-python" }));
    const res = await request(app).get(TASKS).set(await authFor("coordinator"));
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: "service_unavailable", message: "Can't reach partner-python right now. Try again." });
  });
});

describe("assigning", () => {
  const post = async (app: ReturnType<typeof makeApp>["app"], body: object = assignBody, headers: Record<string, string> = {}) =>
    request(app).post(TASKS).set(await authFor("coordinator")).set(headers).send(body);

  test("answers 201 with the task, and sends the request with its trimmed text", async () => {
    const { app, clients, audits } = makeApp();
    const res = await post(app, { ...assignBody, title: " Title search and commitment ", company: " Lone Star Title " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "p-1", status: "assigned", health: "on_track" });
    const [rc, req] = clients.partner.assignTask.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "u-coordinator", role: "coordinator", scope: "all" });
    expect(req).toEqual(
      new partner.AssignTaskRequest({
        transactionId: "t-1",
        partnerType: partner.PartnerType.TITLE,
        title: "Title search and commitment",
        company: "Lone Star Title",
        slaHours: 240,
      }),
    );
    expect(audits()).toEqual([]); // partner-python records what it did
  });

  test("passes the Idempotency-Key on as the request id", async () => {
    const { app, clients } = makeApp();
    await post(app, assignBody, { "Idempotency-Key": "key-123" });
    expect(clients.partner.assignTask.mock.calls[0]![0].requestId).toBe("key-123");
  });

  test("names every wrong field, in the words partner-python would use, and records the failure", async () => {
    const { app, clients, audits } = makeApp();
    const res = await post(app, { partnerType: "notary", title: " ", company: "", slaHours: 3000 });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([
      { field: "partnerType", message: "Choose a partner type." },
      { field: "title", message: "Enter what the partner should do." },
      { field: "company", message: "Enter the partner's company." },
      { field: "slaHours", message: "Use a whole number of hours from 1 to 2,160." },
    ]);
    expect(clients.partner.assignTask).not.toHaveBeenCalled();
    expect(audits()).toEqual([
      expect.objectContaining({ action: "partner.assign", outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { status: "400" } }),
    ]);
  });

  test.each([
    [new common.Conflict({ message: "This transaction is closed, so it takes no new tasks." }), 409, "conflict", "This transaction is closed, so it takes no new tasks."],
    [new common.Unavailable({ message: "no answer", dependency: "transaction-go" }), 503, "service_unavailable", "Can't reach transaction-go right now. Try again."],
    [new common.NotFound({ message: "transaction t-1 not found" }), 404, "not_found", "transaction t-1 not found"],
  ])("a refusal from the service (%s) is recorded without the task's details", async (err, status, code, message) => {
    const { app, clients, audits } = makeApp();
    clients.partner.assignTask.mockRejectedValueOnce(err);
    const res = await post(app);
    expect(res.status).toBe(status);
    expect(res.body.error).toMatchObject({ code, message });
    expect(audits()).toEqual([
      expect.objectContaining({ action: "partner.assign", outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { status: String(status) } }),
    ]);
  });

  test("the service's own validation answer keeps its fields", async () => {
    const { app, clients } = makeApp();
    clients.partner.assignTask.mockRejectedValueOnce(
      new common.ValidationError({ message: "invalid", fields: [new common.FieldError({ field: "company", message: "Enter the partner's company." })] }),
    );
    const res = await post(app);
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "company", message: "Enter the partner's company." }]);
  });
});

describe("updating", () => {
  const STATUS = `${TASKS}/p-1/status`;
  const post = async (app: ReturnType<typeof makeApp>["app"], body: object, headers: Record<string, string> = {}) =>
    request(app).post(STATUS).set(await authFor("coordinator")).set(headers).send(body);

  test("sends the ids as the address gives them, without reading the transaction, and answers the task", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions/T-1/partner-tasks/P-1/status")
      .set(await authFor("coordinator"))
      .send({ status: "blocked", note: " Waiting for the county " });
    expect(res.status).toBe(200);
    expect(res.body).toEqual(TASK);
    expect(clients.transaction.getTransaction).not.toHaveBeenCalled();
    expect(clients.partner.updateTask.mock.calls[0]![1]).toEqual(
      new partner.UpdateTaskRequest({ transactionId: "T-1", taskId: "P-1", status: partner.TaskStatus.BLOCKED, note: "Waiting for the county" }),
    );
    expect(audits()).toEqual([]);
  });

  test("a blank note is no note", async () => {
    const { app, clients } = makeApp();
    await post(app, { status: "in_progress", note: "   " });
    const req = clients.partner.updateTask.mock.calls[0]![1];
    expect(req.status).toBe(partner.TaskStatus.IN_PROGRESS);
    expect(req.note ?? undefined).toBeUndefined();
  });

  test("takes no idempotency key: updates are repeatable by design", async () => {
    const { app, clients } = makeApp();
    await post(app, { status: "done" }, { "Idempotency-Key": "key-123" });
    expect(clients.partner.updateTask.mock.calls[0]![0].requestId).not.toBe("key-123");
  });

  test("a note for blocked or escalated, a status to choose and at most 500 characters", async () => {
    const { app, clients, audits } = makeApp();
    const fields = async (body: object) => (await post(app, body)).body.error.fields;
    expect(await fields({ status: "escalated" })).toEqual([{ field: "note", message: "Say why in a note." }]);
    expect(await fields({ status: "assigned" })).toEqual([{ field: "status", message: "Choose In progress, Blocked, Escalated or Done." }]);
    expect(await fields({ status: "done", note: "n".repeat(501) })).toEqual([{ field: "note", message: "Use at most 500 characters." }]);
    expect(clients.partner.updateTask).not.toHaveBeenCalled();
    expect(audits()).toHaveLength(3);
  });

  test.each([
    [new common.NotFound({ message: "task p-1 not found" }), 404],
    [new common.Conflict({ message: "This task is already done." }), 409],
  ])("a refusal (%s) is recorded with the task's id and no note", async (err, status) => {
    const { app, clients, audits } = makeApp();
    clients.partner.updateTask.mockRejectedValueOnce(err);
    const res = await post(app, { status: "blocked", note: "Call Sam on 555 0100" });
    expect(res.status).toBe(status);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "partner.update", outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { taskId: "p-1", status: String(status) } }),
    ]);
    expect(JSON.stringify(audits())).not.toContain("555");
  });
});

describe("the open tasks", () => {
  const OPEN = "/api/v3/partner-tasks";

  test("GET maps the filter and the page, and answers the page", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get(`${OPEN}?partnerType=escrow&health=overdue&page=2&pageSize=50`).set(await authFor("managing_broker"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [TASK], page: { page: 1, pageSize: 20, total: 1 } });
    const [rc, filter, page] = clients.partner.listOpenTasks.mock.calls[0]!;
    expect(rc).toMatchObject({ role: "managing_broker", scope: "all" });
    expect(filter).toMatchObject({ partnerType: partner.PartnerType.ESCROW, health: partner.TaskHealth.OVERDUE });
    expect(page).toMatchObject({ page: 2, pageSize: 50 });
  });

  test("without a filter, it asks for every open task on the first page", async () => {
    const { app, clients } = makeApp();
    await request(app).get(OPEN).set(await authFor("admin"));
    const [, filter, page] = clients.partner.listOpenTasks.mock.calls[0]!;
    expect(filter.partnerType ?? undefined).toBeUndefined();
    expect(filter.health ?? undefined).toBeUndefined();
    expect(page).toMatchObject({ page: 1, pageSize: 20 });
  });

  test.each(["health=complete", "health=late", "partnerType=notary", "pageSize=101"])("%s is a 400", async (query) => {
    const { app, clients } = makeApp();
    const res = await request(app).get(`${OPEN}?${query}`).set(await authFor("coordinator"));
    expect(res.status).toBe(400);
    expect(clients.partner.listOpenTasks).not.toHaveBeenCalled();
  });
});

describe("closing readiness", () => {
  const READINESS = "/api/v3/transactions/t-1/closing-readiness";

  test("GET answers what the sale still needs", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get(READINESS).set(await authFor("finance"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ready: false,
      openMilestones: ["Final walkthrough"],
      documentsApproved: true,
      openTasks: ["Title search and commitment (Lone Star Title)"],
      totalTasks: 2,
    });
    expect(clients.transaction.getClosingReadiness.mock.calls[0]).toEqual([expect.objectContaining({ role: "finance", scope: "all" }), "t-1"]);
  });

  test("an agent outside the transaction gets transaction-go's 404, and a service that is down a 503", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getClosingReadiness.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-1 not found" }));
    expect((await request(app).get(READINESS).set(await authFor("agent"))).status).toBe(404);
    clients.transaction.getClosingReadiness.mockRejectedValueOnce(new common.Unavailable({ message: "no answer", dependency: "partner-python" }));
    const down = await request(app).get(READINESS).set(await authFor("coordinator"));
    expect(down.status).toBe(503);
    expect(down.body.error.message).toBe("Can't reach partner-python right now. Try again.");
  });

  test("a ready sale", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getClosingReadiness.mockResolvedValueOnce(
      new transaction.ClosingReadiness({ ready: true, openMilestones: [], documentsApproved: true, openTasks: [], totalTasks: 0 }),
    );
    expect((await request(app).get(READINESS).set(await authFor("coordinator"))).body).toEqual({
      ready: true,
      openMilestones: [],
      documentsApproved: true,
      openTasks: [],
      totalTasks: 0,
    });
  });
});
