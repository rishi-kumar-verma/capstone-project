import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, compliance } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, makeApp, sampleAuditEvent } from "./test-helpers.js";

describe("GET /transactions/:id/activity", () => {
  test("loads the transaction in the caller's scope, then its events, with names", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/transactions/t-1/activity?page=2&pageSize=5").set(await authFor("agent"));
    expect(res.status).toBe(200);
    const [rc, id] = clients.transaction.getTransaction.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "u-agent", scope: "own" });
    expect(id).toBe("t-1");
    const [, filter, page] = clients.compliance.listAuditEvents.mock.calls[0]!;
    expect(filter).toMatchObject({ resourceType: "transaction", resourceId: "t-1" });
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    expect(res.body).toEqual({
      items: [
        {
          eventId: "e-1",
          occurredAt: "2027-01-05T09:30:00.000Z",
          source: "transaction-go",
          actorId: "u-coordinator",
          actorName: "Casey Coordinator",
          role: "coordinator",
          action: "milestone.complete",
          resourceType: "transaction",
          resourceId: "t-1",
          outcome: "success",
          details: { milestoneId: "m-1", milestone: "Financing approval" },
        },
      ],
      page: { page: 1, pageSize: 20, total: 1 },
    });
  });

  test("answers 404 outside the caller's scope, without reading the trail", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getTransaction.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-2 not found" }));
    const res = await request(app).get("/api/v3/transactions/t-2/activity").set(await authFor("agent"));
    expect(res.status).toBe(404);
    expect(clients.compliance.listAuditEvents).not.toHaveBeenCalled();
  });

  test("answers 503 while compliance-node is down", async () => {
    const { app, clients } = makeApp();
    clients.compliance.listAuditEvents.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    const res = await request(app).get("/api/v3/transactions/t-1/activity").set(await authFor("coordinator"));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("service_unavailable");
  });
});

describe("GET /audit", () => {
  test("needs audit:read", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/v3/audit").set(await authFor("coordinator"))).status).toBe(403);
    expect((await request(app).get("/api/v3/audit").set(await authFor("compliance"))).status).toBe(200);
  });

  test("passes the filters on, with the to date covering its whole day", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .get("/api/v3/audit?actor=u-finance&action=auth.login&outcome=denied&from=2027-01-04&to=2027-01-05&page=1&pageSize=50")
      .set(await authFor("compliance"));
    expect(res.status).toBe(200);
    const [, filter, page] = clients.compliance.listAuditEvents.mock.calls[0]!;
    expect(filter).toMatchObject({
      actorId: "u-finance",
      action: "auth.login",
      outcome: compliance.AuditOutcome.DENIED,
      from: "2027-01-04T00:00:00.000Z",
      to: "2027-01-06T00:00:00.000Z",
    });
    expect(page).toMatchObject({ page: 1, pageSize: 50 });
  });

  test.each([["from=2027-02-30"], ["pageSize=101"], ["from=2027-01-05&to=2027-01-04"]])("rejects ?%s with 400", async (query) => {
    const { app, clients } = makeApp();
    const res = await request(app).get(`/api/v3/audit?${query}`).set(await authFor("compliance"));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_failed");
    expect(clients.compliance.listAuditEvents).not.toHaveBeenCalled();
  });

  test("falls back to the id for actors the directory does not know", async () => {
    const { app, clients } = makeApp();
    clients.compliance.listAuditEvents.mockResolvedValueOnce(
      new compliance.AuditPage({ items: [sampleAuditEvent({ actorId: "u-ghost" })], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
    );
    const res = await request(app).get("/api/v3/audit").set(await authFor("admin"));
    expect(res.body.items[0].actorName).toBe("u-ghost");
  });
});
