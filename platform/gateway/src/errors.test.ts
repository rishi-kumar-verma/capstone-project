import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common } from "@brokerflow/contracts";
import { toErrorResponse } from "./errors.js";
import { authFor, makeApp } from "./test-helpers.js";

/** Text that only a request body can hold: none of it may reach a log line. */
const SECRET = "marker-only-in-the-body";

describe("toErrorResponse", () => {
  test("a service that could not reach another answers 503, naming it", () => {
    const err = new common.Unavailable({ message: "backoffice-go did not answer", dependency: "backoffice-go" });
    expect(toErrorResponse(err)).toEqual({
      status: 503,
      body: { code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." },
    });
  });

  test("a conflict answers 409 with the service's reason", () => {
    expect(toErrorResponse(new common.Conflict({ message: "This listing is not active." }))).toEqual({
      status: 409,
      body: { code: "conflict", message: "This listing is not active." },
    });
  });
});

describe("a body the gateway can't parse", () => {
  const MILESTONE = "/api/v3/transactions/t-1/milestones/m-1/complete";

  test("malformed JSON on login answers 400, and no log line holds the body", async () => {
    const { app, logs } = makeApp();
    const res = await request(app).post("/api/v3/auth/login").set("Content-Type", "application/json").send(`{"username":"broker","password":"${SECRET}"`);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: "bad_request", message: "The request body isn't valid JSON." });
    expect(JSON.stringify(logs())).not.toContain(SECRET);
  });

  test("malformed JSON on a signed-in route answers 400, and no log line holds the body", async () => {
    const { app, logs } = makeApp();
    const res = await request(app).post(MILESTONE).set(await authFor("finance")).set("Content-Type", "application/json").send(`{"note":"${SECRET}"`);
    expect(res.status).toBe(400);
    expect(res.body.error).toEqual({ code: "bad_request", message: "The request body isn't valid JSON." });
    expect(JSON.stringify(logs())).not.toContain(SECRET);
  });

  test("a JSON body over 100 KB answers 413, and none of it is logged", async () => {
    const { app, logs } = makeApp();
    const body = Buffer.from(`{"note":"${SECRET}","pad":"${"x".repeat(100 * 1024)}"}`);
    // Sent in chunks, and kept alive, so that the client sees the 413 rather than a reset.
    const req = request(app)
      .post(MILESTONE)
      .set({ ...(await authFor("finance")), "Content-Type": "application/json", Connection: "keep-alive" });
    for (let sent = 0; sent < body.length; sent += 16 * 1024) req.write(body.subarray(sent, sent + 16 * 1024));
    const res = await req;
    expect(res.status).toBe(413);
    expect(res.body.error).toEqual({ code: "body_too_large", message: "The request body is too large." });
    expect(JSON.stringify(logs())).not.toContain(SECRET);
  });
});
