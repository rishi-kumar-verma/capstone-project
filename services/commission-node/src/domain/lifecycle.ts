// The life of a commission (ADR-014): draft -> submitted -> approved -> payouts_generated -> paid, and
// submitted -> rejected. decide looks at the transaction's current calculation and answers the change a request makes,
// or "unchanged" when the request repeats what is already so. It throws Refused (Conflict) or Missing (NotFound) when
// the change is not allowed. Pure: the store runs it under the calculation's lock.
import type { PlanTerms, Split } from "./money.js";

export type CommissionStatus = "draft" | "submitted" | "approved" | "rejected" | "payouts_generated" | "paid";
export type PayeeType = "agent" | "referral";
export type PayoutStatus = "generated" | "paid";

/** The numbers of one calculation, frozen when it was made: the money rules' results and what went into them. */
export interface Breakdown extends Split {
  salePriceMinor: number;
  rateBps: number;
  plan: PlanTerms;
  /** Absent without a referral. */
  referralPayee?: string;
}

export interface Payout {
  id: string;
  payeeType: PayeeType;
  payee: string;
  amountMinor: number;
  status: PayoutStatus;
  /** RFC 3339 */
  generatedAt: string;
  paidAt?: string;
  paidBy?: string;
}

/** One calculation of a transaction's commission. Times are RFC 3339. */
export interface Calculation {
  id: string;
  transactionId: string;
  propertyAddress: string;
  agentId: string;
  agentName: string;
  /** Lower-case: an agent's "own" commissions are those with their email. */
  agentEmail: string;
  planId: string;
  planName: string;
  currency: string;
  breakdown: Breakdown;
  status: CommissionStatus;
  preparedBy: string;
  preparedAt: string;
  submittedAt?: string;
  decidedBy?: string;
  decidedAt?: string;
  rejectionReason?: string;
  /** Agent first, then referral. */
  payouts: Payout[];
}

export type Action =
  | { kind: "calculate" }
  | { kind: "submit" }
  | { kind: "approve" }
  | { kind: "reject"; reason: string }
  | { kind: "generatePayouts" }
  | { kind: "markPaid"; payoutId: string };

export interface NewPayout {
  payeeType: PayeeType;
  payee: string;
  amountMinor: number;
}

export type Change =
  /** A new draft; `replaces` is the draft it takes the place of. */
  | { kind: "calculate"; replaces?: string }
  | { kind: "submit" }
  | { kind: "approve" }
  | { kind: "reject"; reason: string }
  /** `paid`: nothing is owed above zero, so the commission is paid at once. */
  | { kind: "generatePayouts"; payouts: NewPayout[]; paid: boolean }
  /** `paid`: this was the last unpaid payout, so the commission is paid. */
  | { kind: "markPaid"; payoutId: string; paid: boolean };

/** The rules don't allow it (Conflict). The message is for the user. */
export class Refused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Refused";
  }
}

/** There is no such commission or payout (NotFound). The message is for the user. */
export class Missing extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Missing";
  }
}

/** How the messages name each status. */
export const LABELS: Record<CommissionStatus, string> = {
  draft: "a draft",
  submitted: "waiting for approval",
  approved: "approved",
  rejected: "rejected",
  payouts_generated: "approved with payouts generated",
  paid: "paid",
};

/** The words of the refusals that name no status. The gateway passes them on to the user as they are. */
export const WORDS = {
  noCommission: "This transaction has no commission yet.",
  noPayout: "Payout not found.",
  preparer: "You prepared this commission, so someone else must approve or reject it.",
  alreadySubmitted: "This commission is already submitted. Only a draft or a rejected commission can be calculated again.",
  requestIdUsed: "This request id was already used for another transaction.",
  changedMeanwhile: "The commission changed while it was being worked out. Try again.",
  notClosed: "Commission can be worked out only after the sale closes.",
  noOffer: "This transaction wasn't opened from an offer, so it has no sale price.",
  noPlan: "Commission plan not found.",
  planNameUsed: "A plan with this name already exists.",
} as const;

const APPROVED_OR_LATER: CommissionStatus[] = ["approved", "payouts_generated", "paid"];

/** One payout for the agent's net and one for the referral, each only when above zero. */
function payoutsOf(c: Calculation): NewPayout[] {
  const { agentNetMinor, referralMinor, referralPayee } = c.breakdown;
  const payouts: NewPayout[] = [];
  if (agentNetMinor > 0) payouts.push({ payeeType: "agent", payee: c.agentName, amountMinor: agentNetMinor });
  if (referralMinor > 0 && referralPayee) payouts.push({ payeeType: "referral", payee: referralPayee, amountMinor: referralMinor });
  return payouts;
}

/**
 * The change `action` makes to the transaction's current calculation (the one that is not rejected, else its latest
 * rejected one; undefined before the first), asked by `actorId`.
 */
export function decide(action: Action, current: Calculation | undefined, actorId: string): Change | "unchanged" {
  if (action.kind === "calculate") {
    if (!current || current.status === "rejected") return { kind: "calculate" };
    if (current.status === "draft") return { kind: "calculate", replaces: current.id };
    throw new Refused(WORDS.alreadySubmitted);
  }
  if (!current) throw new Missing(WORDS.noCommission);
  const { status } = current;
  const label = LABELS[status];

  switch (action.kind) {
    case "submit":
      if (status === "draft") return { kind: "submit" };
      if (status === "rejected") throw new Refused(`Only a draft can be submitted; this commission is ${label}.`);
      return "unchanged";

    case "approve":
    case "reject": {
      if (status === "submitted") {
        if (current.preparedBy === actorId) throw new Refused(WORDS.preparer);
        return action.kind === "approve" ? { kind: "approve" } : { kind: "reject", reason: action.reason };
      }
      const repeat = action.kind === "approve" ? APPROVED_OR_LATER.includes(status) : status === "rejected";
      if (repeat) return "unchanged";
      const verb = action.kind === "approve" ? "approved" : "rejected";
      throw new Refused(`Only a commission waiting for approval can be ${verb}; this commission is ${label}.`);
    }

    case "generatePayouts":
      if (status === "approved") {
        const payouts = payoutsOf(current);
        return { kind: "generatePayouts", payouts, paid: payouts.length === 0 };
      }
      if (status === "payouts_generated" || status === "paid") return "unchanged";
      throw new Refused(`Payouts can be generated only for an approved commission; this commission is ${label}.`);

    case "markPaid": {
      if (status !== "payouts_generated" && status !== "paid") {
        throw new Refused(`Payouts can be marked paid only after they are generated; this commission is ${label}.`);
      }
      const payout = current.payouts.find((p) => p.id === action.payoutId);
      if (!payout) throw new Missing(WORDS.noPayout);
      if (payout.status === "paid") return "unchanged";
      const paid = current.payouts.every((p) => p.id === payout.id || p.status === "paid");
      return { kind: "markPaid", payoutId: payout.id, paid };
    }
  }
}
