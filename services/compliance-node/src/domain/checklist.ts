// The compliance checklist (ADR-011): its six items, each item's status, and the state of a transaction's file.
// Pure functions over plain data. Names are the ones the database stores.

export type SignerRole = "buyer" | "seller";
export type ReviewDecision = "accepted" | "rejected";
export type ItemStatus = "missing" | "awaiting_signatures" | "ready_for_review" | ReviewDecision;
export type FileState = "approved" | "ready_to_approve" | "needs_review" | "waiting";
export type ItemKey =
  | "purchase_agreement"
  | "seller_disclosure"
  | "inspection_report"
  | "appraisal_report"
  | "loan_approval"
  | "closing_disclosure";

export interface ItemDefinition {
  key: ItemKey;
  title: string;
  /** Whose signatures it needs: every party with one of these roles, in this order. */
  signedBy: readonly SignerRole[];
}

/** The same for every transaction. */
export const ITEMS: readonly ItemDefinition[] = [
  { key: "purchase_agreement", title: "Purchase agreement", signedBy: ["buyer", "seller"] },
  { key: "seller_disclosure", title: "Seller's disclosure", signedBy: ["seller", "buyer"] },
  { key: "inspection_report", title: "Inspection report", signedBy: [] },
  { key: "appraisal_report", title: "Appraisal report", signedBy: [] },
  { key: "loan_approval", title: "Loan approval", signedBy: [] },
  { key: "closing_disclosure", title: "Closing disclosure", signedBy: ["buyer"] },
];

export function itemDefinition(key: ItemKey): ItemDefinition {
  return ITEMS.find((item) => item.key === key)!;
}

export interface Signer {
  id: string;
  role: SignerRole;
  name: string;
  signedAt?: string;
  recordedBy?: string;
}

export interface Review {
  decision: ReviewDecision;
  reason?: string;
  reviewerId: string;
  decidedAt: string;
}

/** One uploaded version, with its signatures and the reviewer's latest decision on it. */
export interface DocumentVersion {
  id: string;
  item: ItemKey;
  version: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  objectKey: string;
  uploadedBy: string;
  uploadedAt: string;
  sentAt?: string;
  signers: Signer[];
  review?: Review;
}

export interface Checklist {
  generatedBy: string;
  generatedAt: string;
  approvedBy?: string;
  approvedAt?: string;
}

/** Everything compliance-node keeps about one transaction. No checklist until it is generated. */
export interface ComplianceFile {
  transactionId: string;
  versions: DocumentVersion[];
  checklist?: Checklist;
}

/** An item's versions, newest first. */
export function versionsOf(file: ComplianceFile, item: ItemKey): DocumentVersion[] {
  return file.versions.filter((v) => v.item === item).sort((a, b) => b.version - a.version);
}

/** An item's status, from its latest version. The order of the checks is the spec's. */
export function itemStatus(item: ItemDefinition, latest: DocumentVersion | undefined): ItemStatus {
  if (!latest) return "missing";
  if (latest.review) return latest.review.decision;
  if (item.signedBy.length > 0 && !(latest.sentAt && latest.signers.every((s) => s.signedAt))) return "awaiting_signatures";
  return "ready_for_review";
}

export interface Summary {
  state: FileState;
  readyItems: number;
  acceptedItems: number;
}

/** The file's state and the counts on the reviewer's list. Each change stores all three. */
export function summarize(file: ComplianceFile): Summary {
  const statuses = ITEMS.map((item) => itemStatus(item, versionsOf(file, item.key)[0]));
  const readyItems = statuses.filter((s) => s === "ready_for_review").length;
  const acceptedItems = statuses.filter((s) => s === "accepted").length;
  let state: FileState = "waiting";
  if (file.checklist?.approvedAt) state = "approved";
  else if (acceptedItems === ITEMS.length) state = "ready_to_approve";
  else if (readyItems > 0) state = "needs_review";
  return { state, readyItems, acceptedItems };
}
