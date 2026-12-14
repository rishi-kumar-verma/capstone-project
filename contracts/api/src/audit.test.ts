import { describe, expect, it } from "@jest/globals";
import { ActivityQuery, AuditEntry, AuditQuery } from "./audit.js";

describe("AuditQuery", () => {
  it("defaults the page and coerces query strings", () => {
    expect(AuditQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(AuditQuery.parse({ actor: "u-finance", outcome: "denied", from: "2027-01-04", to: "2027-01-05", page: "2", pageSize: "50" })).toEqual({
      actor: "u-finance",
      outcome: "denied",
      from: "2027-01-04",
      to: "2027-01-05",
      page: 2,
      pageSize: 50,
    });
  });

  it.each([
    ["a page size over 100", { pageSize: "101" }, "pageSize"],
    ["an unknown outcome", { outcome: "maybe" }, "outcome"],
    ["a date that does not exist", { from: "2027-02-30" }, "from"],
    ["a date in another format", { to: "05/01/2027" }, "to"],
    ["to before from", { from: "2027-01-05", to: "2027-01-04" }, "to"],
  ])("rejects %s", (_name, query, field) => {
    const result = AuditQuery.safeParse(query);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });
});

describe("ActivityQuery", () => {
  it("pages 20 at a time by default", () => {
    expect(ActivityQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
  });
});

describe("AuditEntry", () => {
  it("accepts an entry without the optional fields", () => {
    const entry = {
      eventId: "e-1",
      occurredAt: "2027-01-05T10:00:00.000Z",
      source: "gateway",
      actorId: "anonymous",
      actorName: "anonymous",
      action: "auth.login",
      resourceType: "session",
      outcome: "failure",
      details: { username: "nobody" },
    };
    expect(AuditEntry.parse(entry)).toEqual(entry);
  });
});
