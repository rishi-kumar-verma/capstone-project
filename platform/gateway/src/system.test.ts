import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { SystemHealth } from "@brokerflow/api-contracts";
import { common } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { assignVariant } from "./middleware/experiments.js";
import { authFor, makeApp } from "./test-helpers.js";

describe("system health", () => {
  test("reports every service and marks failures as down", async () => {
    const { app, clients } = makeApp();
    clients.health.mockImplementation(async (name: string) => {
      if (name === "partner-python") throw new ThriftCallError("transport", "refused");
      return new common.HealthStatus({ service: name, version: "1.0", state: common.HealthState.OK, checks: {} });
    });
    const res = await request(app).get("/api/v3/system/health").set(await authFor("admin"));
    expect(res.status).toBe(200);
    const body = SystemHealth.parse(res.body);
    expect(body.services.find((s) => s.name === "partner-python")).toMatchObject({ state: "down", version: null });
    expect(body.services.find((s) => s.name === "transaction-go")).toMatchObject({ state: "ok", version: "1.0" });
  });
});

describe("correlation ids", () => {
  test("a valid X-Correlation-Id is echoed and passed to the service", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .post("/api/v3/transactions/t-1/milestones/m-1/complete")
      .set(await authFor("coordinator"))
      .set("X-Correlation-Id", "web-abc.123_x")
      .send({});
    expect(res.headers["x-correlation-id"]).toBe("web-abc.123_x");
    expect(clients.transaction.completeMilestone.mock.calls[0]![0]).toMatchObject({ correlationId: "web-abc.123_x" });
  });

  test("the gateway's own audit events carry the correlation and request ids", async () => {
    const { app, audits } = makeApp();
    await request(app)
      .post("/api/v3/transactions/t-1/milestones/m-1/complete")
      .set(await authFor("finance"))
      .set("X-Correlation-Id", "web-abc.123_x")
      .send({});
    expect(audits()[0]).toMatchObject({ outcome: "denied", correlationId: "web-abc.123_x", requestId: expect.any(String) });
  });

  test.each([
    ["missing", undefined],
    ["unsafe characters", "abc def<script>"],
    ["too long", "a".repeat(101)],
  ])("%s → a new UUID is generated", async (_name, header) => {
    const { app } = makeApp();
    const req = request(app).get("/healthz");
    if (header) req.set("X-Correlation-Id", header);
    const res = await req;
    expect(res.headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("error responses carry it too", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/api/v3/transactions").set("X-Correlation-Id", "c-1");
    expect(res.status).toBe(401);
    expect(res.headers["x-correlation-id"]).toBe("c-1");
  });
});

describe("edge concerns", () => {
  test("request ids are echoed and experiments assigned", async () => {
    const { app } = makeApp();
    const res = await request(app).get("/api/v3/me").set(await authFor("coordinator")).set("X-Request-Id", "abc");
    expect(res.headers["x-request-id"]).toBe("abc");
    const expected = assignVariant("u-coordinator", { name: "timeline-layout", variants: ["control", "compact"] });
    expect(res.headers["x-experiments"]).toBe(`timeline-layout=${expected}`);
    expect(res.body.experiments).toEqual({ "timeline-layout": expected });
  });

  test("variants are deterministic", () => {
    const exp = { name: "x", variants: ["a", "b"] };
    expect(assignVariant("u1", exp)).toBe(assignVariant("u1", exp));
  });

  test("probes and JSON 404s", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/healthz")).status).toBe(200);
    expect((await request(app).get("/readyz")).status).toBe(200);
    const res = await request(app).get("/api/v3/nope").set(await authFor("admin"));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});
