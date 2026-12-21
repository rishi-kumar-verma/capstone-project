import { z } from "zod";
import { blankToUndefined, isoDate, isValidDate } from "./input.js";

// Enum names are the lowercase Thrift enum names (contracts/thrift/transaction.thrift).
export const TransactionStatus = z.enum(["active", "closed", "cancelled"]);
export type TransactionStatus = z.infer<typeof TransactionStatus>;
export const PartyRole = z.enum(["buyer", "seller", "buyer_agent", "listing_agent", "lender"]);
export type PartyRole = z.infer<typeof PartyRole>;
export const MilestoneType = z.enum(["earnest_money", "inspection", "appraisal", "financing", "final_walkthrough", "closing"]);
export type MilestoneType = z.infer<typeof MilestoneType>;
export const MilestoneStatus = z.enum(["pending", "done"]);
export type MilestoneStatus = z.infer<typeof MilestoneStatus>;
export const MilestoneHealth = z.enum(["on_track", "at_risk", "overdue", "complete"]);
export type MilestoneHealth = z.infer<typeof MilestoneHealth>;

// ---- requests ----

export const PartyInput = z.object({
  role: PartyRole,
  name: z.string().trim().min(1, { error: "Enter a name." }).max(100, { error: "Use at most 100 characters." }),
  email: z.preprocess(blankToUndefined, z.email({ error: "Enter a valid email address." }).optional()),
  organization: z.preprocess(blankToUndefined, z.string().max(100, { error: "Use at most 100 characters." }).optional()),
});
export type PartyInput = z.infer<typeof PartyInput>;

export const CreateTransactionRequest = z
  .object({
    propertyAddress: z
      .string({ error: "Enter the property address." })
      .trim()
      .min(5, { error: "Enter the property address (at least 5 characters)." })
      .max(200, { error: "Use at most 200 characters." }),
    office: z
      .string({ error: "Enter the office." })
      .trim()
      .min(1, { error: "Enter the office." })
      .max(100, { error: "Use at most 100 characters." }),
    acceptedDate: isoDate("accepted date"),
    closingDate: isoDate("closing date"),
    parties: z
      .array(PartyInput, { error: "Add the parties." })
      .min(1, { error: "Add at least one party." })
      .max(10, { error: "Add at most 10 parties." }),
  })
  // Compared only when both dates are valid, so a malformed date gets one error, not two.
  .refine((v) => !isValidDate(v.acceptedDate) || !isValidDate(v.closingDate) || v.closingDate > v.acceptedDate, {
    path: ["closingDate"],
    error: "The closing date must be after the accepted date.",
  });
export type CreateTransactionRequest = z.infer<typeof CreateTransactionRequest>;
export type CreateTransactionInput = z.input<typeof CreateTransactionRequest>;

/** GET /transactions query string. */
export const TransactionFilter = z.object({
  status: TransactionStatus.optional(),
  q: z.preprocess(blankToUndefined, z.string().max(200).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type TransactionFilter = z.infer<typeof TransactionFilter>;

export const CompleteMilestoneRequest = z.object({
  evidence: z.preprocess(blankToUndefined, z.string().max(2000, { error: "Use at most 2000 characters." }).optional()),
});
export type CompleteMilestoneRequest = z.infer<typeof CompleteMilestoneRequest>;

// ---- responses ----

export const Party = z.object({
  role: PartyRole,
  name: z.string(),
  email: z.string().optional(),
  organization: z.string().optional(),
});
export type Party = z.infer<typeof Party>;

export const Milestone = z.object({
  id: z.string(),
  type: MilestoneType,
  title: z.string(),
  dueDate: z.string(),
  ownerRole: z.string(),
  status: MilestoneStatus,
  health: MilestoneHealth,
  dependsOn: z.array(MilestoneType),
  evidence: z.string().optional(),
  completedAt: z.string().optional(),
  completedBy: z.string().optional(),
});
export type Milestone = z.infer<typeof Milestone>;

export const Transaction = z.object({
  id: z.string(),
  propertyAddress: z.string(),
  office: z.string(),
  coordinatorId: z.string(),
  acceptedDate: z.string(),
  closingDate: z.string(),
  status: TransactionStatus,
  parties: z.array(Party),
  milestones: z.array(Milestone),
  summary: z.object({ total: z.number().int(), done: z.number().int(), atRisk: z.number().int(), overdue: z.number().int() }),
  createdAt: z.string(),
  /** The accepted offer this transaction was opened from (step 7); absent for the blank form's. */
  offerId: z.string().optional(),
});
export type Transaction = z.infer<typeof Transaction>;

export const PageInfo = z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() });
export type PageInfo = z.infer<typeof PageInfo>;

export const TransactionPage = z.object({ items: z.array(Transaction), page: PageInfo });
export type TransactionPage = z.infer<typeof TransactionPage>;

const count = z.number().int().nonnegative();

/** GET /transactions/stats: every key is present, zero when nothing matches. */
export const TransactionStats = z.object({
  byStatus: z.record(TransactionStatus, count),
  milestonesByHealth: z.record(MilestoneHealth, count),
});
export type TransactionStats = z.infer<typeof TransactionStats>;

/** GET /transactions/:id/closing-readiness: what the Closing milestone still needs (ADR-013). */
export const ClosingReadiness = z.object({
  ready: z.boolean(),
  /** Titles of the open milestones other than Closing, in template order. */
  openMilestones: z.array(z.string()),
  documentsApproved: z.boolean(),
  /** "Title search and commitment (Lone Star Title)", oldest first. */
  openTasks: z.array(z.string()),
  /** How many tasks there are, open or done. */
  totalTasks: z.number().int().nonnegative(),
});
export type ClosingReadiness = z.infer<typeof ClosingReadiness>;
