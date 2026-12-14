import { z } from "zod";
import { blankToUndefined, isoDate, requiredEmail, stateCode, text } from "./input.js";
import { PageInfo } from "./transactions.js";

// Agents and their licenses, as the gateway serves them from backoffice-go (demo steps 1-2).

export const AgentStatus = z.enum(["onboarding", "active"]);
export type AgentStatus = z.infer<typeof AgentStatus>;
export const LicenseStatus = z.enum(["pending", "verified", "rejected"]);
export type LicenseStatus = z.infer<typeof LicenseStatus>;

// ---- requests ----

export const LicenseInput = z.object({
  state: stateCode(),
  number: z
    .string({ error: "Use up to 30 letters, digits and dashes." })
    .trim()
    .regex(/^[A-Za-z0-9-]{1,30}$/, { error: "Use up to 30 letters, digits and dashes." }),
  /** The service checks that it is after today. */
  expiresOn: isoDate("expiry date"),
});
export type LicenseInput = z.infer<typeof LicenseInput>;
export type LicenseFormInput = z.input<typeof LicenseInput>;

export const OnboardAgentRequest = z.object({
  name: text("Enter the agent's name.", 100),
  email: requiredEmail(),
  officeId: z.string({ error: "Choose one of the offices." }).min(1, { error: "Choose one of the offices." }),
  license: LicenseInput,
});
export type OnboardAgentRequest = z.infer<typeof OnboardAgentRequest>;
export type OnboardAgentInput = z.input<typeof OnboardAgentRequest>;

export const RejectLicenseRequest = z.object({ reason: text("Give a reason.", 500) });
export type RejectLicenseRequest = z.infer<typeof RejectLicenseRequest>;

/** GET /agents query string. */
export const AgentFilter = z.object({
  status: AgentStatus.optional(),
  q: z.preprocess(blankToUndefined, z.string().max(200).optional()),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type AgentFilter = z.infer<typeof AgentFilter>;

// ---- responses ----

export const Office = z.object({ id: z.string(), name: z.string(), region: z.string() });
export type Office = z.infer<typeof Office>;

/** GET /offices, by name. */
export const OfficeList = z.object({ items: z.array(Office) });
export type OfficeList = z.infer<typeof OfficeList>;

export const License = z.object({
  state: z.string(),
  number: z.string(),
  expiresOn: z.string(),
  status: LicenseStatus,
  /** The deciding user's id, e.g. "u-broker". */
  decidedBy: z.string().optional(),
  decidedAt: z.string().optional(),
  rejectionReason: z.string().optional(),
});
export type License = z.infer<typeof License>;

export const Agent = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  office: Office,
  status: AgentStatus,
  license: License,
  createdAt: z.string(),
  /** Active, verified and unexpired today: the agent's listings can be published. */
  mayList: z.boolean(),
});
export type Agent = z.infer<typeof Agent>;

export const AgentPage = z.object({ items: z.array(Agent), page: PageInfo });
export type AgentPage = z.infer<typeof AgentPage>;
