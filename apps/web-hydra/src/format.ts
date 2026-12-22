import { DEMO_DIRECTORY } from "@brokerflow/api-contracts";

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "2027-02-15" (or an RFC 3339 timestamp) -> "Feb 15, 2027". */
export function formatDate(value: string | undefined): string {
  if (!value) return "";
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(date.getTime()) ? value : DATE.format(date);
}

const ROLE_LABELS: Record<string, string> = {
  coordinator: "Transaction coordinator",
  compliance: "Compliance reviewer",
  finance: "Finance",
  office_manager: "Office manager",
  managing_broker: "Managing broker",
  agent: "Agent",
  admin: "Administrator",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

export const PARTY_ROLES: Record<string, string> = {
  buyer: "Buyer",
  seller: "Seller",
  buyer_agent: "Buyer's agent",
  listing_agent: "Listing agent",
  lender: "Lender",
};

export const TRANSACTION_STATUSES: Record<string, string> = {
  active: "Active",
  closed: "Closed",
  cancelled: "Cancelled",
};

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const DATE_TIME = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Dec 13, 17:17", in the viewer's time zone. */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME.format(date);
}

export const AGENT_STATUSES: Record<string, string> = { onboarding: "Onboarding", active: "Active" };
export const LICENSE_STATUSES: Record<string, string> = { pending: "Pending", verified: "Verified", rejected: "Rejected" };
export const LISTING_STATUSES: Record<string, string> = { draft: "Draft", active: "Active", under_contract: "Under contract", sold: "Sold" };
export const OFFER_STATUSES: Record<string, string> = { received: "Received", accepted: "Accepted", rejected: "Rejected" };
/** A compliance file's state, in the order the reviewer works through them. */
export const FILE_STATES: Record<string, string> = {
  needs_review: "Needs review",
  waiting: "Waiting on others",
  ready_to_approve: "Ready to approve",
  approved: "Approved",
};
export const PARTNER_TYPES: Record<string, string> = {
  escrow: "Escrow",
  title: "Title",
  mortgage: "Mortgage",
  inspection: "Inspection",
  appraisal: "Appraisal",
};
export const TASK_STATUSES: Record<string, string> = {
  assigned: "Assigned",
  in_progress: "In progress",
  blocked: "Blocked",
  escalated: "Escalated",
  done: "Done",
};
/** An open partner task's health, most urgent first. */
export const TASK_HEALTH: Record<string, string> = { overdue: "Overdue", due_soon: "Due soon", on_track: "On track" };
export const COMMISSION_STATUSES: Record<string, string> = {
  draft: "Draft",
  submitted: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  payouts_generated: "Payouts generated",
  paid: "Paid",
};
export const PAYOUT_STATUSES: Record<string, string> = { generated: "Generated", paid: "Paid" };
export const PAYEE_TYPES: Record<string, string> = { agent: "Agent", referral: "Referral" };

/** 7000 -> "70%", 325 -> "3.25%", 1 -> "0.01%". */
export function formatPercent(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** What the user typed as a percentage -> whole basis points ("3" -> 300, "3.25" -> 325); undefined when it is not a number. */
export function percentToBps(text: string): number | undefined {
  const trimmed = text.trim();
  const value = Number(trimmed);
  // Number() also takes "1e2", "0x10" and "Infinity": only digits with at most one point are a percentage.
  if (trimmed === "" || !Number.isFinite(value) || value < 0 || [...trimmed].some((c) => c !== "." && (c < "0" || c > "9"))) return undefined;
  // More than two decimals is not whole basis points: refuse it rather than round it.
  if ((trimmed.split(".")[1]?.length ?? 0) > 2) return undefined;
  return Math.round(value * 100);
}

export const PROPERTY_TYPES: Record<string, string> = {
  single_family: "Single family",
  condo: "Condo",
  townhouse: "Townhouse",
  multi_family: "Multi-family",
  land: "Land",
};

const CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** 15000 -> "$15,000.00": commission amounts have cents. */
export function formatDollarsAndCents(amount: number): string {
  return CENTS.format(amount);
}

const DOLLARS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** 512000 -> "$512,000". */
export function formatDollars(amount: number): string {
  return DOLLARS.format(amount);
}

/** 395 -> "$395", 395.5 -> "$395.50": a plan's fee shows cents only when it has them. */
export function formatFee(amount: number): string {
  return Number.isInteger(amount) ? DOLLARS.format(amount) : CENTS.format(amount);
}

/** "12 Harbour St, Austin, TX 78701". */
export function addressLine(p: { address: string; city: string; state: string; postalCode: string }): string {
  return `${p.address}, ${p.city}, ${p.state} ${p.postalCode}`;
}

/** A demo user's name from their id ("u-broker" -> "Taylor Broker"), or the id when unknown. */
export function personName(id: string | undefined): string {
  if (!id) return "";
  return DEMO_DIRECTORY.find((u) => `u-${u.username}` === id)?.name ?? id;
}
