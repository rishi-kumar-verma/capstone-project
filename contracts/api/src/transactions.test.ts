import { describe, expect, test } from "@jest/globals";
import {
  CompleteMilestoneRequest,
  CreateTransactionRequest,
  Transaction,
  TransactionFilter,
  TransactionPage,
  TransactionStats,
} from "./transactions.js";
import { toFieldErrors } from "./errors.js";

const valid = {
  propertyAddress: "  12 Harbour St  ",
  office: "Downtown",
  acceptedDate: "2027-01-04",
  closingDate: "2027-02-15",
  parties: [
    { role: "buyer", name: "Alex Buyer", email: "alex@example.com" },
    { role: "seller", name: "Sam Seller" },
  ],
};

const fieldsOf = (input: unknown) => {
  const result = CreateTransactionRequest.safeParse(input);
  if (result.success) return {};
  return Object.fromEntries(toFieldErrors(result.error).map((f) => [f.field, f.message]));
};

describe("CreateTransactionRequest", () => {
  test("accepts a valid request and trims text", () => {
    const parsed = CreateTransactionRequest.parse(valid);
    expect(parsed.propertyAddress).toBe("12 Harbour St");
    expect(parsed.parties).toHaveLength(2);
  });

  test("requires the property address, 5 to 200 characters after trimming", () => {
    expect(fieldsOf({ ...valid, propertyAddress: "   1   " })).toHaveProperty("propertyAddress");
    expect(fieldsOf({ ...valid, propertyAddress: "x".repeat(201) })).toHaveProperty("propertyAddress");
    expect(fieldsOf({ ...valid, propertyAddress: undefined })).toHaveProperty("propertyAddress");
    expect(fieldsOf({ ...valid, propertyAddress: "1 A St" })).toEqual({});
  });

  test("requires the office, 1 to 100 characters", () => {
    expect(fieldsOf({ ...valid, office: "  " })).toHaveProperty("office");
    expect(fieldsOf({ ...valid, office: "x".repeat(101) })).toHaveProperty("office");
  });

  test("dates are ISO calendar dates", () => {
    const fields = fieldsOf({ ...valid, acceptedDate: "01/04/2027", closingDate: "2027-02-30" });
    expect(fields).toHaveProperty("acceptedDate");
    expect(fields).toHaveProperty("closingDate");
    // A malformed closing date gets the format error only, not also "must be after".
    expect(fieldsOf({ ...valid, closingDate: "soon" }).closingDate).toMatch(/YYYY-MM-DD/);
  });

  test("closingDate must be after acceptedDate, reported on closingDate", () => {
    const fields = fieldsOf({ ...valid, closingDate: "2027-01-04" });
    expect(Object.keys(fields)).toEqual(["closingDate"]);
    expect(fields.closingDate).toMatch(/after the accepted date/);
  });

  test("needs 1 to 10 parties", () => {
    expect(fieldsOf({ ...valid, parties: [] })).toHaveProperty("parties");
    const eleven = Array.from({ length: 11 }, (_, i) => ({ role: "buyer", name: `P${i}` }));
    expect(fieldsOf({ ...valid, parties: eleven })).toHaveProperty("parties");
  });

  test("party email, when present, must be valid; empty means absent", () => {
    const fields = fieldsOf({ ...valid, parties: [{ role: "buyer", name: "A", email: "not-an-email" }] });
    expect(fields).toHaveProperty(["parties.0.email"]);
    const parsed = CreateTransactionRequest.parse({ ...valid, parties: [{ role: "buyer", name: "A", email: "" }] });
    expect(parsed.parties[0]?.email).toBeUndefined();
  });

  test("party role is one of the five roles", () => {
    for (const role of ["buyer", "seller", "buyer_agent", "listing_agent", "lender"]) {
      expect(fieldsOf({ ...valid, parties: [{ role, name: "A" }] })).toEqual({});
    }
    expect(fieldsOf({ ...valid, parties: [{ role: "BUYER", name: "A" }] })).toHaveProperty(["parties.0.role"]);
    expect(fieldsOf({ ...valid, parties: [{ role: "buyer", name: " " }] })).toHaveProperty(["parties.0.name"]);
  });
});

describe("TransactionFilter", () => {
  test("parses query strings with defaults", () => {
    expect(TransactionFilter.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(TransactionFilter.parse({ status: "active", q: "  oak ", page: "2", pageSize: "50" })).toEqual({
      status: "active",
      q: "oak",
      page: 2,
      pageSize: 50,
    });
  });

  test("rejects unknown statuses and out-of-range paging", () => {
    expect(TransactionFilter.safeParse({ status: "open" }).success).toBe(false);
    expect(TransactionFilter.safeParse({ page: "0" }).success).toBe(false);
    expect(TransactionFilter.safeParse({ pageSize: "101" }).success).toBe(false);
  });

  test("an empty search is dropped", () => {
    expect(TransactionFilter.parse({ q: "   " })).toEqual({ page: 1, pageSize: 20 });
  });
});

describe("CompleteMilestoneRequest", () => {
  test("evidence is optional, trimmed and bounded", () => {
    expect(CompleteMilestoneRequest.parse({})).toEqual({});
    expect(CompleteMilestoneRequest.parse({ evidence: "  receipt  " })).toEqual({ evidence: "receipt" });
    expect(CompleteMilestoneRequest.parse({ evidence: "  " })).toEqual({});
    expect(CompleteMilestoneRequest.safeParse({ evidence: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("response schemas", () => {
  const transaction = {
    id: "t-1",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status: "active",
    parties: [{ role: "buyer", name: "Alex", email: "alex@example.com" }],
    milestones: [
      {
        id: "m-1",
        type: "earnest_money",
        title: "Earnest money deposited",
        dueDate: "2027-01-07",
        ownerRole: "coordinator",
        status: "pending",
        health: "at_risk",
        dependsOn: [],
      },
    ],
    summary: { total: 6, done: 0, atRisk: 1, overdue: 0 },
    createdAt: "2027-01-04T10:00:00Z",
  };

  test("Transaction and TransactionPage accept the gateway's output", () => {
    expect(Transaction.parse(transaction)).toEqual(transaction);
    expect(TransactionPage.parse({ items: [transaction], page: { page: 1, pageSize: 20, total: 1 } }).items).toHaveLength(1);
  });

  test("TransactionStats needs every status and health key", () => {
    const stats = {
      byStatus: { active: 2, closed: 1, cancelled: 0 },
      milestonesByHealth: { on_track: 10, at_risk: 2, overdue: 0, complete: 0 },
    };
    expect(TransactionStats.parse(stats)).toEqual(stats);
    expect(TransactionStats.safeParse({ ...stats, byStatus: { active: 2 } }).success).toBe(false);
  });
});
