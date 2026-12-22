// The limits and the words of commission-node's input checks. contracts/api/src/commissions.ts uses the same words.

export const LIMITS = {
  minRateBps: 1, maxRateBps: 1000, maxPlanName: 80, maxAgentSplitBps: 10_000,
  maxBrokerageFeeMinor: 1_000_000, maxReferralBps: 5000, maxReferralPayee: 120, maxReason: 500,
} as const;

export const MESSAGES = {
  plan: "Choose a commission plan.",
  rate: "Enter a rate from 0.01% to 10%.",
  referralPayee: "Enter who referred the buyer, in 120 characters or fewer.",
  noReferralFee: "This plan has no referral fee.",
  planName: "Enter a plan name of 80 characters or fewer.",
  agentSplit: "Enter an agent split from 0% to 100%.",
  brokerageFee: "Enter a fee from $0 to $10,000.",
  referralFee: "Enter a referral fee from 0% to 50%.",
  reason: "Say why the commission is rejected, in 500 characters or fewer.",
} as const;

export interface FieldProblem { field: string; message: string }

// C0 controls, DEL and C1 controls.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Removes control characters and surrounding spaces. */
export function cleanText(value: string | undefined): string {
  return (value ?? "").replace(CONTROL, "").trim();
}

const intIn = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;

/** referralPayee is optional: blank after cleaning means "no referral". */
export function checkCalculate(req: { planId: string; rateBps: number; referralPayee?: string }): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (!cleanText(req.planId)) problems.push({ field: "planId", message: MESSAGES.plan });
  if (!intIn(req.rateBps, LIMITS.minRateBps, LIMITS.maxRateBps)) problems.push({ field: "rateBps", message: MESSAGES.rate });
  if (cleanText(req.referralPayee).length > LIMITS.maxReferralPayee) problems.push({ field: "referralPayee", message: MESSAGES.referralPayee });
  return problems;
}

export function checkPlan(req: { name: string; agentSplitBps: number; brokerageFeeMinor: number; referralBps: number }): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const name = cleanText(req.name);
  if (!name || name.length > LIMITS.maxPlanName) problems.push({ field: "name", message: MESSAGES.planName });
  if (!intIn(req.agentSplitBps, 0, LIMITS.maxAgentSplitBps)) problems.push({ field: "agentSplitBps", message: MESSAGES.agentSplit });
  if (!intIn(req.brokerageFeeMinor, 0, LIMITS.maxBrokerageFeeMinor)) problems.push({ field: "brokerageFee", message: MESSAGES.brokerageFee });
  if (!intIn(req.referralBps, 0, LIMITS.maxReferralBps)) problems.push({ field: "referralBps", message: MESSAGES.referralFee });
  return problems;
}

export function checkReason(reason: string): FieldProblem[] {
  const r = cleanText(reason);
  return r && r.length <= LIMITS.maxReason ? [] : [{ field: "reason", message: MESSAGES.reason }];
}
