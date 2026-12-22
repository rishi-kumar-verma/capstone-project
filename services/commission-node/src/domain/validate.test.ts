import { describe, expect, it } from "@jest/globals";
import { checkCalculate, checkPlan, checkReason, cleanText, MESSAGES } from "./validate.js";

const calc = { planId: "p-1", rateBps: 300 };
const plan = { name: "Acme", agentSplitBps: 7000, brokerageFeeMinor: 39_500, referralBps: 2500 };

describe("cleanText", () => {
  it("removes C0, DEL and C1 controls and trims", () => {
    expect(cleanText("  Acme\u0007 Referrals\n ")).toBe("Acme Referrals");
    expect(cleanText("a\u007fb\u0085c")).toBe("abc");
    expect(cleanText(undefined)).toBe("");
  });
});

describe("checkCalculate", () => {
  it("accepts a valid request, with or without a payee", () => {
    expect(checkCalculate(calc)).toEqual([]);
    expect(checkCalculate({ ...calc, referralPayee: "Acme Referrals" })).toEqual([]);
    expect(checkCalculate({ ...calc, referralPayee: "\u0007 " })).toEqual([]);
  });
  it("needs a plan", () => {
    expect(checkCalculate({ ...calc, planId: " \u0007" })).toEqual([{ field: "planId", message: MESSAGES.plan }]);
  });
  it("keeps the rate from 1 to 1000 basis points", () => {
    for (const rateBps of [0, 1001, 2.5, -1])
      expect(checkCalculate({ ...calc, rateBps })).toEqual([{ field: "rateBps", message: "Enter a rate from 0.01% to 10%." }]);
    expect(checkCalculate({ ...calc, rateBps: 1 })).toEqual([]);
    expect(checkCalculate({ ...calc, rateBps: 1000 })).toEqual([]);
  });
  it("keeps the referral payee to 120 characters", () => {
    expect(checkCalculate({ ...calc, referralPayee: "x".repeat(121) })).toEqual([
      { field: "referralPayee", message: "Enter who referred the buyer, in 120 characters or fewer." },
    ]);
    expect(checkCalculate({ ...calc, referralPayee: "x".repeat(120) })).toEqual([]);
  });
});

describe("checkPlan", () => {
  it("accepts a valid plan and the edges", () => {
    expect(checkPlan(plan)).toEqual([]);
    expect(checkPlan({ name: "x".repeat(80), agentSplitBps: 0, brokerageFeeMinor: 0, referralBps: 0 })).toEqual([]);
    expect(checkPlan({ name: "x", agentSplitBps: 10_000, brokerageFeeMinor: 1_000_000, referralBps: 5000 })).toEqual([]);
  });
  it("needs a name of 1 to 80 characters", () => {
    const bad = [{ field: "name", message: "Enter a plan name of 80 characters or fewer." }];
    expect(checkPlan({ ...plan, name: "\u0007 " })).toEqual(bad);
    expect(checkPlan({ ...plan, name: "x".repeat(81) })).toEqual(bad);
  });
  it("keeps the agent split from 0 to 10000", () => {
    for (const agentSplitBps of [-1, 10_001, 1.5])
      expect(checkPlan({ ...plan, agentSplitBps })).toEqual([{ field: "agentSplitBps", message: "Enter an agent split from 0% to 100%." }]);
  });
  it("keeps the fee from 0 to 1,000,000", () => {
    for (const brokerageFeeMinor of [-1, 1_000_001])
      expect(checkPlan({ ...plan, brokerageFeeMinor })).toEqual([{ field: "brokerageFee", message: "Enter a fee from $0 to $10,000." }]);
  });
  it("keeps the referral fee from 0 to 5000", () => {
    for (const referralBps of [-1, 5001])
      expect(checkPlan({ ...plan, referralBps })).toEqual([{ field: "referralBps", message: "Enter a referral fee from 0% to 50%." }]);
  });
});

describe("checkReason", () => {
  const bad = [{ field: "reason", message: "Say why the commission is rejected, in 500 characters or fewer." }];
  it("needs 1 to 500 characters", () => {
    expect(checkReason("Price is wrong")).toEqual([]);
    expect(checkReason("x".repeat(500))).toEqual([]);
    expect(checkReason("x".repeat(501))).toEqual(bad);
    expect(checkReason("")).toEqual(bad);
    expect(checkReason(" \u0007\n")).toEqual(bad);
  });
});
