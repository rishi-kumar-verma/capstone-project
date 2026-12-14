import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { backoffice, common } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, makeApp, onboardBody, sampleAgent } from "./test-helpers.js";

describe("offices and agents", () => {
  test("GET /offices lists the offices", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/api/v3/offices").set(await authFor("office_manager"));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        { id: "o-1", name: "Downtown", region: "Central" },
        { id: "o-2", name: "Uptown", region: "North" },
      ],
    });
  });

  test("GET /agents maps the filter and the agents", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/agents?status=onboarding&q=riley&page=2&pageSize=5").set(await authFor("managing_broker"));
    expect(res.status).toBe(200);
    const [rc, filter, page] = clients.backoffice.listAgents.mock.calls[0]!;
    expect(rc).toMatchObject({ role: "managing_broker", scope: "all" });
    expect(filter).toMatchObject({ status: backoffice.AgentStatus.ONBOARDING, query: "riley" });
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    expect(res.body).toEqual({
      items: [
        {
          id: "a-1",
          name: "Riley Agent",
          email: "agent@brokerflow.example",
          office: { id: "o-1", name: "Downtown", region: "Central" },
          status: "onboarding",
          license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30", status: "pending" },
          createdAt: "2027-01-05T09:00:00Z",
          mayList: false,
        },
      ],
      page: { page: 1, pageSize: 20, total: 1 },
    });
  });

  test("a bad filter → 400 before calling the service", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/agents?status=retired").set(await authFor("office_manager"));
    expect(res.status).toBe(400);
    expect(clients.backoffice.listAgents).not.toHaveBeenCalled();
  });

  test("GET /agents/:id and GET /agents/me", async () => {
    const { app, clients } = makeApp();
    expect((await request(app).get("/api/v3/agents/a-1").set(await authFor("admin"))).status).toBe(200);
    expect(clients.backoffice.getAgent.mock.calls[0]![1]).toBe("a-1");

    const me = await request(app).get("/api/v3/agents/me").set(await authFor("agent"));
    expect(me.status).toBe(200);
    expect(clients.backoffice.findAgentByEmail.mock.calls[0]![1]).toBe("agent@brokerflow.example");
    expect(clients.backoffice.getAgent).toHaveBeenCalledTimes(1);

    clients.backoffice.findAgentByEmail.mockRejectedValueOnce(new common.NotFound({ message: "agent not found" }));
    expect((await request(app).get("/api/v3/agents/me").set(await authFor("agent"))).status).toBe(404);
  });
});

describe("onboarding", () => {
  test("validates and maps the request; 201 with the agent", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app).post("/api/v3/agents").set(await authFor("office_manager")).send({ ...onboardBody(), name: " Riley Agent " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: "a-1", status: "onboarding", license: { status: "pending" } });
    const [, req] = clients.backoffice.onboardAgent.mock.calls[0]!;
    expect(req).toMatchObject({ name: "Riley Agent", email: "agent@brokerflow.example", officeId: "o-1" });
    expect(req.license).toMatchObject({ state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" });
    // backoffice-go records the success in the same database transaction.
    expect(audits()).toEqual([]);
  });

  test("a malformed body → 400 with dotted fields, recorded as a failure", async () => {
    const { app, clients, audits } = makeApp();
    const res = await request(app)
      .post("/api/v3/agents")
      .set(await authFor("office_manager"))
      .send({ ...onboardBody(), license: { state: "Texas", number: "TX-1", expiresOn: "2028-06-30" } });
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "license.state", message: "Use the two-letter state code, e.g. TX." }]);
    expect(clients.backoffice.onboardAgent).not.toHaveBeenCalled();
    expect(audits()).toEqual([expect.objectContaining({ action: "agent.onboard", outcome: "failure", details: { status: "400" } })]);
  });

  test("the service's field errors reach the form", async () => {
    const { app, clients } = makeApp();
    clients.backoffice.onboardAgent.mockRejectedValueOnce(
      new common.ValidationError({
        message: "agent is invalid",
        fields: [new common.FieldError({ field: "email", message: "An agent with this email is already onboarded." })],
      }),
    );
    const res = await request(app).post("/api/v3/agents").set(await authFor("office_manager")).send(onboardBody());
    expect(res.status).toBe(400);
    expect(res.body.error.fields).toEqual([{ field: "email", message: "An agent with this email is already onboarded." }]);
  });

  test("backoffice-go unreachable → 503", async () => {
    const { app, clients } = makeApp();
    clients.backoffice.onboardAgent.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    const res = await request(app).post("/api/v3/agents").set(await authFor("office_manager")).send(onboardBody());
    expect(res.status).toBe(503);
  });
});

describe("license decisions", () => {
  test("the broker verifies; the agent comes back active", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).post("/api/v3/agents/a-1/license/verify").set(await authFor("managing_broker")).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "active", mayList: true });
    expect(clients.backoffice.verifyLicense.mock.calls[0]![1]).toBe("a-1");
  });

  test("a refused decision answers 409 with the reason and is recorded", async () => {
    const { app, clients, audits } = makeApp();
    clients.backoffice.verifyLicense.mockRejectedValueOnce(new common.Conflict({ message: "Only a pending license can be verified or rejected." }));
    const res = await request(app).post("/api/v3/agents/a-1/license/verify").set(await authFor("managing_broker")).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Only a pending license can be verified or rejected.");
    expect(audits()).toEqual([
      expect.objectContaining({ action: "license.verify", outcome: "failure", resourceType: "agent", resourceId: "a-1", details: { status: "409" } }),
    ]);
  });

  test("rejecting needs a reason", async () => {
    const { app, clients } = makeApp();
    const blank = await request(app).post("/api/v3/agents/a-1/license/reject").set(await authFor("managing_broker")).send({ reason: " " });
    expect(blank.status).toBe(400);
    expect(blank.body.error.fields).toEqual([{ field: "reason", message: "Give a reason." }]);
    const ok = await request(app).post("/api/v3/agents/a-1/license/reject").set(await authFor("managing_broker")).send({ reason: " Wrong number " });
    expect(ok.status).toBe(200);
    expect(clients.backoffice.rejectLicense.mock.calls[0]!.slice(1)).toEqual(["a-1", "Wrong number"]);
  });

  test("the office manager corrects a rejected license", async () => {
    const { app, clients } = makeApp();
    clients.backoffice.updateLicense.mockResolvedValueOnce(sampleAgent());
    const res = await request(app)
      .put("/api/v3/agents/a-1/license")
      .set(await authFor("office_manager"))
      .send({ state: "tx", number: "TX-0612346", expiresOn: "2028-06-30" });
    expect(res.status).toBe(200);
    const [, id, license] = clients.backoffice.updateLicense.mock.calls[0]!;
    expect(id).toBe("a-1");
    expect(license).toMatchObject({ state: "TX", number: "TX-0612346", expiresOn: "2028-06-30" });
  });

  test("the office manager may not verify, and the refusal names the permission", async () => {
    const { app, audits } = makeApp();
    const res = await request(app).post("/api/v3/agents/a-1/license/verify").set(await authFor("office_manager")).send({});
    expect(res.status).toBe(403);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "license.verify", outcome: "denied", resourceType: "agent", resourceId: "a-1" }),
    ]);
  });
});
