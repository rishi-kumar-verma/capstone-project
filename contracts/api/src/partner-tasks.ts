import { z } from "zod";
import { blankNumberToUndefined, blankToUndefined, text } from "./input.js";
import { PageInfo } from "./transactions.js";

// Tasks for outside partners, as the gateway serves them from partner-python. Enum names are the lowercase Thrift
// enum names (contracts/thrift/partner.thrift). The limits and the words of the errors are partner-python's
// (services/partner-python/src/partner_service/domain.py): the user reads the same text whichever side refuses.
// recordedBy is a user id.

export const PartnerType = z.enum(["escrow", "title", "mortgage", "inspection", "appraisal"]);
export type PartnerType = z.infer<typeof PartnerType>;
export const PartnerTaskStatus = z.enum(["assigned", "in_progress", "blocked", "escalated", "done"]);
export type PartnerTaskStatus = z.infer<typeof PartnerTaskStatus>;
/** Computed when the task is read; "complete" is a task that is done. */
export const PartnerTaskHealth = z.enum(["on_track", "due_soon", "overdue", "complete"]);
export type PartnerTaskHealth = z.infer<typeof PartnerTaskHealth>;

export const MAX_PARTNER_TASK_TITLE = 120;
export const MAX_PARTNER_COMPANY = 100;
export const MAX_PARTNER_NOTE = 500;
export const MAX_SLA_HOURS = 2160; // 90 days

/** What the form starts with for each partner type. The server applies no defaults. */
export const PARTNER_TASK_DEFAULTS: Record<PartnerType, { title: string; slaHours: number }> = {
  escrow: { title: "Open escrow and confirm the deposit", slaHours: 48 },
  title: { title: "Title search and commitment", slaHours: 240 },
  mortgage: { title: "Loan approval", slaHours: 504 },
  inspection: { title: "Home inspection report", slaHours: 168 },
  appraisal: { title: "Appraisal report", slaHours: 336 },
};

// ---- requests ----

const slaHours = `Use a whole number of hours from 1 to ${MAX_SLA_HOURS.toLocaleString("en-US")}.`;

/** POST /transactions/:id/partner-tasks */
export const AssignPartnerTaskRequest = z.object({
  partnerType: z.enum(PartnerType.options, { error: "Choose a partner type." }),
  title: text("Enter what the partner should do.", MAX_PARTNER_TASK_TITLE),
  company: text("Enter the partner's company.", MAX_PARTNER_COMPANY),
  slaHours: z.preprocess(
    blankNumberToUndefined,
    z.number({ error: slaHours }).int({ error: slaHours }).min(1, { error: slaHours }).max(MAX_SLA_HOURS, { error: slaHours }),
  ),
});
export type AssignPartnerTaskRequest = z.infer<typeof AssignPartnerTaskRequest>;

/** POST /transactions/:id/partner-tasks/:taskId/status. A blank note is no note. */
export const UpdatePartnerTaskRequest = z
  .object({
    status: z.enum(["in_progress", "blocked", "escalated", "done"], { error: "Choose In progress, Blocked, Escalated or Done." }),
    note: z.preprocess(blankToUndefined, z.string().max(MAX_PARTNER_NOTE, { error: `Use at most ${MAX_PARTNER_NOTE} characters.` }).optional()),
  })
  .superRefine((value, ctx) => {
    if (value.note === undefined && (value.status === "blocked" || value.status === "escalated")) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why in a note." });
    }
  });
export type UpdatePartnerTaskRequest = z.infer<typeof UpdatePartnerTaskRequest>;

/** GET /partner-tasks query string: the tasks that are not done. */
export const PartnerTasksQuery = z.object({
  partnerType: PartnerType.optional(),
  health: PartnerTaskHealth.exclude(["complete"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PartnerTasksQuery = z.infer<typeof PartnerTasksQuery>;

// ---- responses ----

export const PartnerTaskChange = z.object({
  status: PartnerTaskStatus,
  note: z.string().optional(),
  recordedBy: z.string(),
  recordedAt: z.string(),
});
export type PartnerTaskChange = z.infer<typeof PartnerTaskChange>;

export const PartnerTask = z.object({
  id: z.string(),
  transactionId: z.string(),
  /** The property's address, copied from the transaction when the task is assigned. */
  address: z.string(),
  partnerType: PartnerType,
  title: z.string(),
  company: z.string(),
  slaHours: z.number().int(),
  dueAt: z.string(),
  status: PartnerTaskStatus,
  health: PartnerTaskHealth,
  createdAt: z.string(),
  /** Newest first; the first entry is the current status. */
  history: z.array(PartnerTaskChange),
});
export type PartnerTask = z.infer<typeof PartnerTask>;

/** A transaction's tasks, oldest first. */
export const PartnerTaskList = z.object({ items: z.array(PartnerTask) });
export type PartnerTaskList = z.infer<typeof PartnerTaskList>;

export const PartnerTaskPage = z.object({ items: z.array(PartnerTask), page: PageInfo });
export type PartnerTaskPage = z.infer<typeof PartnerTaskPage>;
