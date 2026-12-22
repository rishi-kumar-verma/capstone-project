import { z } from "zod";
import { blankToUndefined } from "./input.js";
import { PageInfo } from "./transactions.js";

// Commission and payouts, as the gateway serves them from commission-node (ADR-014). Enum names are the lowercase
// Thrift enum names (contracts/thrift/commission.thrift). Money is dollars as a JSON number; percentages are integer
// basis points (7000 = 70%). The limits and words of the errors are commission-node's.

/** The words of the errors: a copy of MESSAGES in services/commission-node/src/domain/validate.ts. */
export const COMMISSION_MESSAGES = {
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
const M = COMMISSION_MESSAGES;

/** A required line of text, trimmed, 1 to max characters, with one message for every failure. */
const text = (message: string, max: number) => z.string({ error: message }).trim().min(1, { error: message }).max(max, { error: message });
const bps = (message: string, min: number, max: number) =>
  z.number({ error: message }).int({ error: message }).min(min, { error: message }).max(max, { error: message });

export const CommissionStatus = z.enum(["draft", "submitted", "approved", "rejected", "payouts_generated", "paid"]);
export type CommissionStatus = z.infer<typeof CommissionStatus>;
export const PayeeType = z.enum(["agent", "referral"]);
export type PayeeType = z.infer<typeof PayeeType>;
export const PayoutStatus = z.enum(["generated", "paid"]);
export type PayoutStatus = z.infer<typeof PayoutStatus>;

// ---- requests ----

/** POST /commission-plans */
export const CreateCommissionPlanRequest = z.object({
  name: text(M.planName, 80),
  agentSplitBps: bps(M.agentSplit, 0, 10_000),
  brokerageFee: z
    .number({ error: M.brokerageFee })
    .min(0, { error: M.brokerageFee })
    .max(10_000, { error: M.brokerageFee })
    .multipleOf(0.01, { error: M.brokerageFee }),
  referralBps: bps(M.referralFee, 0, 5000),
});
export type CreateCommissionPlanRequest = z.infer<typeof CreateCommissionPlanRequest>;

/** POST /transactions/:id/commission. A blank referral payee is none. */
export const CalculateCommissionRequest = z.object({
  planId: z.string({ error: M.plan }).trim().min(1, { error: M.plan }),
  rateBps: bps(M.rate, 1, 1000),
  referralPayee: z.preprocess(blankToUndefined, text(M.referralPayee, 120).optional()),
});
export type CalculateCommissionRequest = z.infer<typeof CalculateCommissionRequest>;

/** POST /transactions/:id/commission/reject */
export const RejectCommissionRequest = z.object({ reason: text(M.reason, 500) });
export type RejectCommissionRequest = z.infer<typeof RejectCommissionRequest>;

/** GET /commissions query string. */
export const CommissionsQuery = z.object({
  status: CommissionStatus.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type CommissionsQuery = z.infer<typeof CommissionsQuery>;

// ---- responses (money in dollars, percentages in basis points) ----

export const CommissionPlan = z.object({ id: z.string(), name: z.string(), agentSplitBps: z.number(), brokerageFee: z.number(), referralBps: z.number() });
export type CommissionPlan = z.infer<typeof CommissionPlan>;

export const CommissionBreakdown = z.object({
  currency: z.string(),
  salePrice: z.number(),
  rateBps: z.number(),
  gross: z.number(),
  referralPayee: z.string().optional(),
  referralBps: z.number(),
  referral: z.number(),
  agentSplitBps: z.number(),
  agentShare: z.number(),
  brokerageShare: z.number(),
  brokerageFee: z.number(),
  agentNet: z.number(),
  brokerageTotal: z.number(),
});
export type CommissionBreakdown = z.infer<typeof CommissionBreakdown>;

export const Payout = z.object({
  id: z.string(),
  payeeType: PayeeType,
  payee: z.string(),
  amount: z.number(),
  status: PayoutStatus,
  generatedAt: z.string(),
  paidAt: z.string().optional(),
  /** A user id. */
  paidBy: z.string().optional(),
});
export type Payout = z.infer<typeof Payout>;

export const Commission = z.object({
  id: z.string(),
  transactionId: z.string(),
  propertyAddress: z.string(),
  agentId: z.string(),
  agentName: z.string(),
  planId: z.string(),
  planName: z.string(),
  breakdown: CommissionBreakdown,
  status: CommissionStatus,
  /** User ids. */
  preparedBy: z.string(),
  preparedAt: z.string(),
  submittedAt: z.string().optional(),
  decidedBy: z.string().optional(),
  decidedAt: z.string().optional(),
  rejectionReason: z.string().optional(),
  payouts: z.array(Payout),
});
export type Commission = z.infer<typeof Commission>;

export const CommissionView = z.object({ commission: Commission.nullable() });
export type CommissionView = z.infer<typeof CommissionView>;
export const CommissionPage = z.object({ items: z.array(Commission), page: PageInfo });
export type CommissionPage = z.infer<typeof CommissionPage>;
export const CommissionPlanList = z.object({ items: z.array(CommissionPlan) });
export type CommissionPlanList = z.infer<typeof CommissionPlanList>;
