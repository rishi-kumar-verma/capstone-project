import { describe, expect, it } from "@jest/globals";
import { percentOf, split } from "./money.js";

const STANDARD = { agentSplitBps: 7000, brokerageFeeMinor: 39_500, referralBps: 2500 };

describe("money rules", () => {
  it("works out the spec's example with a referral", () => {
    expect(split({ salePriceMinor: 50_000_000, rateBps: 300, plan: STANDARD, referral: true })).toEqual({
      grossMinor: 1_500_000, referralMinor: 375_000, agentShareMinor: 787_500, brokerageShareMinor: 337_500,
      feeMinor: 39_500, agentNetMinor: 748_000, brokerageTotalMinor: 377_000,
    });
  });
  it("works out the spec's example without a referral", () => {
    expect(split({ salePriceMinor: 50_000_000, rateBps: 300, plan: STANDARD, referral: false })).toEqual({
      grossMinor: 1_500_000, referralMinor: 0, agentShareMinor: 1_050_000, brokerageShareMinor: 450_000,
      feeMinor: 39_500, agentNetMinor: 1_010_500, brokerageTotalMinor: 489_500,
    });
  });
  it("rounds half a cent up and less than half down", () => {
    expect(percentOf(1, 5000)).toBe(1);
    expect(percentOf(1, 4999)).toBe(0);
    expect(percentOf(333, 5000)).toBe(167);
  });
  it("takes the fee only up to the agent's share", () => {
    const s = split({ salePriceMinor: 100_000, rateBps: 100, plan: { ...STANDARD, agentSplitBps: 1000 }, referral: false });
    expect(s).toMatchObject({ grossMinor: 1000, agentShareMinor: 100, feeMinor: 100, agentNetMinor: 0, brokerageTotalMinor: 1000 });
  });
  it("always adds up to the gross, with no part below zero", () => {
    for (const price of [1, 99, 12_345_67, 50_000_000, 10_000_000_000])
      for (const rateBps of [1, 250, 333, 1000])
        for (const agentSplitBps of [0, 3333, 7000, 10_000])
          for (const referralBps of [0, 2500, 5000])
            for (const referral of [true, false]) {
              const s = split({ salePriceMinor: price, rateBps, plan: { agentSplitBps, brokerageFeeMinor: 39_500, referralBps }, referral });
              expect(s.referralMinor + s.agentNetMinor + s.brokerageTotalMinor).toBe(s.grossMinor);
              for (const v of Object.values(s)) expect(v).toBeGreaterThanOrEqual(0);
            }
  });
});
