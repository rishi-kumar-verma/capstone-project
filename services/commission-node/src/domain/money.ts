// The money rules of a commission (ADR-014). Integers in minor units; percentages in basis points.
// Inputs are bounded (a sale price up to $100,000,000, a rate up to 10%), so every product stays below 2^53.

export interface PlanTerms { agentSplitBps: number; brokerageFeeMinor: number; referralBps: number }
export interface SplitInput { salePriceMinor: number; rateBps: number; plan: PlanTerms; referral: boolean }
export interface Split {
  grossMinor: number; referralMinor: number; agentShareMinor: number; brokerageShareMinor: number;
  feeMinor: number; agentNetMinor: number; brokerageTotalMinor: number;
}

/** amountMinor x bps / 10000, rounded half up to the cent. */
export function percentOf(amountMinor: number, bps: number): number {
  return Math.floor((amountMinor * bps + 5000) / 10000);
}

/** Gross, referral off the top, then the agent's split; the flat fee comes out of the agent's share and the
 *  brokerage keeps every remainder, so referral + agentNet + brokerageTotal = gross. */
export function split({ salePriceMinor, rateBps, plan, referral }: SplitInput): Split {
  const grossMinor = percentOf(salePriceMinor, rateBps);
  const referralMinor = referral ? percentOf(grossMinor, plan.referralBps) : 0;
  const remaining = grossMinor - referralMinor;
  const agentShareMinor = percentOf(remaining, plan.agentSplitBps);
  const brokerageShareMinor = remaining - agentShareMinor;
  const feeMinor = Math.min(plan.brokerageFeeMinor, agentShareMinor);
  return {
    grossMinor, referralMinor, agentShareMinor, brokerageShareMinor, feeMinor,
    agentNetMinor: agentShareMinor - feeMinor,
    brokerageTotalMinor: brokerageShareMinor + feeMinor,
  };
}
