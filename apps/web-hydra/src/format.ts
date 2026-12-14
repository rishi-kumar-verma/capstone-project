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
