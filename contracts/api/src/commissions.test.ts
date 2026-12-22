import { describe, expect, test } from "@jest/globals";
import type { z } from "zod";
import { CalculateCommissionRequest, COMMISSION_MESSAGES as M, CommissionsQuery, CommissionView, CreateCommissionPlanRequest, RejectCommissionRequest } from "./commissions.js";
import { toFieldErrors } from "./errors.js";

const fieldsOf = (schema: z.ZodType, input: unknown) => {
  const result = schema.safeParse(input);
  return result.success ? [] : toFieldErrors(result.error);
};

describe("creating a plan", () => {
  const plan = { name: "Team 60/40", agentSplitBps: 6000, brokerageFee: 395, referralBps: 2500 };
  test("a valid plan is trimmed", () => {
    expect(CreateCommissionPlanRequest.parse({ ...plan, name: "  Team 60/40 " })).toEqual(plan);
    expect(CreateCommissionPlanRequest.parse({ ...plan, agentSplitBps: 0, brokerageFee: 10_000, referralBps: 5000 })).toBeTruthy();
  });
  test("each wrong field is named, in commission-node's words", () => {
    expect(fieldsOf(CreateCommissionPlanRequest, { name: " ", agentSplitBps: 10_001, brokerageFee: 10_000.01, referralBps: 5001 })).toEqual([
      { field: "name", message: M.planName },
      { field: "agentSplitBps", message: M.agentSplit },
      { field: "brokerageFee", message: M.brokerageFee },
      { field: "referralBps", message: M.referralFee },
    ]);
    expect(fieldsOf(CreateCommissionPlanRequest, { name: "n".repeat(81), agentSplitBps: 70.5, brokerageFee: 1.005, referralBps: -1 })).toEqual([
      { field: "name", message: M.planName },
      { field: "agentSplitBps", message: M.agentSplit },
      { field: "brokerageFee", message: M.brokerageFee },
      { field: "referralBps", message: M.referralFee },
    ]);
    expect(fieldsOf(CreateCommissionPlanRequest, {}).map((f) => f.message)).toEqual([M.planName, M.agentSplit, M.brokerageFee, M.referralFee]);
  });
});

describe("calculating", () => {
  test("a blank referral payee is none, and a payee is trimmed", () => {
    expect(CalculateCommissionRequest.parse({ planId: " p-1 ", rateBps: 300, referralPayee: "   " })).toEqual({ planId: "p-1", rateBps: 300 });
    expect(CalculateCommissionRequest.parse({ planId: "p-1", rateBps: 300, referralPayee: " Pat " })).toEqual({ planId: "p-1", rateBps: 300, referralPayee: "Pat" });
  });
  test("each wrong field is named", () => {
    expect(fieldsOf(CalculateCommissionRequest, { planId: " ", rateBps: 0 })).toEqual([
      { field: "planId", message: M.plan },
      { field: "rateBps", message: M.rate },
    ]);
    expect(fieldsOf(CalculateCommissionRequest, { planId: "p", rateBps: 1001 })).toEqual([{ field: "rateBps", message: M.rate }]);
    expect(fieldsOf(CalculateCommissionRequest, { planId: "p", rateBps: 2.5 })).toEqual([{ field: "rateBps", message: M.rate }]);
    expect(fieldsOf(CalculateCommissionRequest, { planId: "p", rateBps: 300, referralPayee: "x".repeat(121) })).toEqual([
      { field: "referralPayee", message: M.referralPayee },
    ]);
  });
});

describe("rejecting", () => {
  test("a reason of 1 to 500 characters", () => {
    expect(RejectCommissionRequest.parse({ reason: " Wrong plan " })).toEqual({ reason: "Wrong plan" });
    expect(fieldsOf(RejectCommissionRequest, { reason: "  " })).toEqual([{ field: "reason", message: M.reason }]);
    expect(fieldsOf(RejectCommissionRequest, { reason: "r".repeat(501) })).toEqual([{ field: "reason", message: M.reason }]);
  });
});

test("the list query defaults its page and caps its size", () => {
  expect(CommissionsQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
  expect(CommissionsQuery.parse({ status: "payouts_generated", page: "2" })).toEqual({ status: "payouts_generated", page: 2, pageSize: 20 });
  expect(CommissionsQuery.safeParse({ status: "open" }).success).toBe(false);
  expect(CommissionsQuery.safeParse({ pageSize: 101 }).success).toBe(false);
});

test("a view may hold no commission", () => {
  expect(CommissionView.parse({ commission: null })).toEqual({ commission: null });
});
