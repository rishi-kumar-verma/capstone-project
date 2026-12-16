import { describe, expect, it } from "@jest/globals";
import { compliance } from "@brokerflow/contracts";
import { MAX_BATCH, toAuditEvent, validateEvents, validateQuery, whereClause, type AuditRow } from "./audit.js";

const { AuditEvent, AuditFilter, AuditOutcome } = compliance;

const event = (over: Record<string, unknown> = {}) =>
  new AuditEvent({
    eventId: "0b7e6c1a-7a5c-4f43-9c11-1d4a5f0e8a21",
    occurredAt: "2027-01-05T10:00:00.123456Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId: "t-1",
    outcome: AuditOutcome.SUCCESS,
    details: { milestone: "Home inspection" },
    ...over,
  });

const fields = (errors: { field: string }[]) => errors.map((e) => e.field);

describe("validateEvents", () => {
  it("accepts well-formed events", () => {
    expect(validateEvents([event(), event({ role: null, resourceId: null, details: null })])).toEqual([]);
  });

  it("names each bad field with the event's position", () => {
    const bad = event({
      eventId: "not-a-uuid",
      occurredAt: "yesterday",
      source: "",
      action: "Transaction:Create",
      outcome: 9,
      details: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "v"])),
    });
    expect(fields(validateEvents([event(), bad]))).toEqual([
      "events[1].eventId",
      "events[1].occurredAt",
      "events[1].source",
      "events[1].action",
      "events[1].outcome",
      "events[1].details",
    ]);
  });

  // Postgres can't store NUL in text or jsonb. An event let through here would fail there on every retry,
  // and hold up every event behind it.
  it.each([
    ["source", { source: "gate\0way" }, "events[0].source"],
    ["actorId", { actorId: "u\0" }, "events[0].actorId"],
    ["role", { role: "\0" }, "events[0].role"],
    ["resourceType", { resourceType: "a\0b" }, "events[0].resourceType"],
    ["resourceId", { resourceId: "\0" }, "events[0].resourceId"],
    ["requestId", { requestId: "r\0" }, "events[0].requestId"],
    ["correlationId", { correlationId: "c\0" }, "events[0].correlationId"],
    ["traceId", { traceId: "t\0" }, "events[0].traceId"],
    ["a detail's name", { details: { "user\0name": "x" } }, "events[0].details"],
    ["a detail's value", { details: { username: "a\0b" } }, "events[0].details"],
  ])("refuses a NUL character in %s", (_name, over, field) => {
    expect(fields(validateEvents([event(over)]))).toEqual([field]);
  });

  // resource_id is in an index, and Postgres refuses an index entry over about 2,700 bytes.
  it("refuses a resource id over 200 characters", () => {
    expect(validateEvents([event({ resourceId: "x".repeat(200) })])).toEqual([]);
    expect(fields(validateEvents([event({ resourceId: "x".repeat(201) })]))).toEqual(["events[0].resourceId"]);
  });

  // The caller picks X-Request-Id: refusing a long one would let anyone keep their own changes out of the trail.
  it("accepts a long request id", () => {
    expect(validateEvents([event({ requestId: "r".repeat(8000) })])).toEqual([]);
  });

  it("refuses more than 100 events in one call", () => {
    const errors = validateEvents(Array.from({ length: MAX_BATCH + 1 }, () => event()));
    expect(errors).toEqual([expect.objectContaining({ field: "events", message: "At most 100 events per call" })]);
  });
});

describe("validateQuery", () => {
  it("accepts an empty filter and the default page", () => {
    expect(validateQuery(new AuditFilter(), 1, 20)).toEqual([]);
  });

  it("names bad dates, outcomes and paging", () => {
    const filter = new AuditFilter({ from: "2027-01-05", to: "soon", outcome: 9 as never }); // 9 is no AuditOutcome
    expect(fields(validateQuery(filter, 0, 101))).toEqual(["filter.from", "filter.to", "filter.outcome", "page.page", "page.pageSize"]);
  });
});

describe("whereClause", () => {
  it("is empty without filters", () => {
    expect(whereClause(new AuditFilter())).toEqual({ sql: "", params: [] });
  });

  it("numbers the parameters in order", () => {
    const filter = new AuditFilter({
      resourceType: "transaction",
      resourceId: "t-1",
      actorId: "u-agent",
      action: "milestone.complete",
      outcome: AuditOutcome.DENIED,
      from: "2027-01-05T00:00:00Z",
      to: "2027-01-06T00:00:00Z",
    });
    expect(whereClause(filter)).toEqual({
      sql: "WHERE resource_type = $1 AND resource_id = $2 AND actor_id = $3 AND action = $4 AND outcome = $5 AND occurred_at >= $6 AND occurred_at < $7",
      params: ["transaction", "t-1", "u-agent", "milestone.complete", "denied", "2027-01-05T00:00:00Z", "2027-01-06T00:00:00Z"],
    });
  });
});

describe("toAuditEvent", () => {
  it("maps a row back to the Thrift event", () => {
    const row: AuditRow = {
      event_id: "0b7e6c1a-7a5c-4f43-9c11-1d4a5f0e8a21",
      occurred_at: new Date("2027-01-05T10:00:00.000Z"),
      source: "gateway",
      actor_id: "anonymous",
      role: null,
      action: "auth.login",
      resource_type: "session",
      resource_id: null,
      outcome: "failure",
      details: { username: "nobody" },
      request_id: "r-1",
      correlation_id: null,
      trace_id: null,
    };
    expect(toAuditEvent(row)).toMatchObject({
      eventId: row.event_id,
      occurredAt: "2027-01-05T10:00:00.000Z",
      source: "gateway",
      actorId: "anonymous",
      role: null,
      action: "auth.login",
      resourceType: "session",
      resourceId: null,
      outcome: AuditOutcome.FAILURE,
      details: { username: "nobody" },
      requestId: "r-1",
    });
  });
});
