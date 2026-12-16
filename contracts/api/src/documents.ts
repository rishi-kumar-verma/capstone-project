import { z } from "zod";
import { text } from "./input.js";
import { PageInfo } from "./transactions.js";

// A transaction's documents, checklist, signatures and reviews, as the gateway serves them from compliance-node
// (ADR-011, demo steps 10-13). Enum names are the lowercase Thrift enum names (contracts/thrift/compliance.thrift).
// uploadedBy, recordedBy, reviewerId, generatedBy and approvedBy are user ids.

/** In checklist order. */
export const ChecklistItemType = z.enum([
  "purchase_agreement",
  "seller_disclosure",
  "inspection_report",
  "appraisal_report",
  "loan_approval",
  "closing_disclosure",
]);
export type ChecklistItemType = z.infer<typeof ChecklistItemType>;

export const CHECKLIST_ITEM_TITLES: Record<ChecklistItemType, string> = {
  purchase_agreement: "Purchase agreement",
  seller_disclosure: "Seller's disclosure",
  inspection_report: "Inspection report",
  appraisal_report: "Appraisal report",
  loan_approval: "Loan approval",
  closing_disclosure: "Closing disclosure",
};

export const ItemStatus = z.enum(["missing", "awaiting_signatures", "ready_for_review", "accepted", "rejected"]);
export type ItemStatus = z.infer<typeof ItemStatus>;
export const FileState = z.enum(["needs_review", "waiting", "ready_to_approve", "approved"]);
export type FileState = z.infer<typeof FileState>;
export const SignerRole = z.enum(["buyer", "seller"]);
export type SignerRole = z.infer<typeof SignerRole>;
export const ReviewDecision = z.enum(["accepted", "rejected"]);
export type ReviewDecision = z.infer<typeof ReviewDecision>;

/** The same limits at every step: the page, the web server, the gateway and compliance-node. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TYPES: readonly string[] = ["application/pdf", "image/png", "image/jpeg"];
export const FILE_TOO_LARGE = "The file is larger than 10 MB.";
export const WRONG_FILE_TYPE = "Upload a PDF, PNG or JPEG file.";

// ---- requests ----

/** POST /transactions/:id/documents query string. The body is the file and the X-File-Name header its name. */
export const UploadDocumentQuery = z.object({ item: z.enum(ChecklistItemType.options, { error: "Choose an item on the checklist." }) });
export type UploadDocumentQuery = z.infer<typeof UploadDocumentQuery>;

export const ReviewDocumentRequest = z.discriminatedUnion(
  "decision",
  [z.object({ decision: z.literal("accepted") }), z.object({ decision: z.literal("rejected"), reason: text("Give a reason.", 500) })],
  { error: "Accept or reject." },
);
export type ReviewDocumentRequest = z.infer<typeof ReviewDocumentRequest>;

/** GET /compliance/files query string. */
export const ComplianceFilesQuery = z.object({
  state: FileState.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ComplianceFilesQuery = z.infer<typeof ComplianceFilesQuery>;

// ---- responses ----

export const DocumentSigner = z.object({
  id: z.string(),
  role: SignerRole,
  name: z.string(),
  signedAt: z.string().optional(),
  recordedBy: z.string().optional(),
});
export type DocumentSigner = z.infer<typeof DocumentSigner>;

export const DocumentReview = z.object({
  decision: ReviewDecision,
  reason: z.string().optional(),
  reviewerId: z.string(),
  decidedAt: z.string(),
});
export type DocumentReview = z.infer<typeof DocumentReview>;

/** One uploaded version. */
export const DocumentVersion = z.object({
  id: z.string(),
  version: z.number().int(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  uploadedBy: z.string(),
  uploadedAt: z.string(),
  sentForSignatureAt: z.string().optional(),
  /** Empty until it is sent for signature. */
  signers: z.array(DocumentSigner),
  /** The latest decision. */
  review: DocumentReview.optional(),
});
export type DocumentVersion = z.infer<typeof DocumentVersion>;

export const ChecklistItem = z.object({
  type: ChecklistItemType,
  /** Who must sign; empty when nobody does. */
  signedBy: z.array(SignerRole),
  status: ItemStatus,
  /** Newest first. */
  versions: z.array(DocumentVersion),
});
export type ChecklistItem = z.infer<typeof ChecklistItem>;

/** Every document route answers with the whole file. The fields after items are absent until the checklist is generated. */
export const ComplianceFile = z.object({
  transactionId: z.string(),
  items: z.array(ChecklistItem),
  state: FileState.optional(),
  generatedBy: z.string().optional(),
  generatedAt: z.string().optional(),
  approvedBy: z.string().optional(),
  approvedAt: z.string().optional(),
});
export type ComplianceFile = z.infer<typeof ComplianceFile>;

/** A row of the reviewer's list. */
export const ComplianceFileSummary = z.object({
  transactionId: z.string(),
  address: z.string(),
  closingDate: z.string(),
  state: FileState,
  readyItems: z.number().int(),
  acceptedItems: z.number().int(),
  totalItems: z.number().int(),
});
export type ComplianceFileSummary = z.infer<typeof ComplianceFileSummary>;

export const ComplianceFilePage = z.object({ items: z.array(ComplianceFileSummary), page: PageInfo });
export type ComplianceFilePage = z.infer<typeof ComplianceFilePage>;
