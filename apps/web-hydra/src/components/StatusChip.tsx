import type { ReactNode } from "react";
import { COMMISSION_STATUSES, FILE_STATES, PAYOUT_STATUSES, TASK_STATUSES } from "../format";
import { AlertIcon, BlockIcon, CheckIcon, ClockIcon, DotIcon, PencilIcon } from "./icons";
import { Chip } from "./ui";

const STATUSES: Record<string, { label: string; kind: string; icon: ReactNode }> = {
  onboarding: { label: "Onboarding", kind: "degraded", icon: <ClockIcon size={14} /> },
  pending: { label: "Pending", kind: "degraded", icon: <ClockIcon size={14} /> },
  received: { label: "Received", kind: "degraded", icon: <ClockIcon size={14} /> },
  draft: { label: "Draft", kind: "cancelled", icon: <PencilIcon size={14} /> },
  active: { label: "Active", kind: "active", icon: <DotIcon size={14} /> },
  verified: { label: "Verified", kind: "ok", icon: <CheckIcon size={14} /> },
  accepted: { label: "Accepted", kind: "ok", icon: <CheckIcon size={14} /> },
  under_contract: { label: "Under contract", kind: "ok", icon: <CheckIcon size={14} /> },
  sold: { label: "Sold", kind: "closed", icon: <CheckIcon size={14} /> },
  rejected: { label: "Rejected", kind: "down", icon: <BlockIcon size={14} /> },
  missing: { label: "Missing", kind: "cancelled", icon: <AlertIcon size={14} /> },
  awaiting_signatures: { label: "Awaiting signatures", kind: "degraded", icon: <PencilIcon size={14} /> },
  ready_for_review: { label: "Ready for review", kind: "active", icon: <DotIcon size={14} /> },
  needs_review: { label: FILE_STATES.needs_review!, kind: "active", icon: <DotIcon size={14} /> },
  waiting: { label: FILE_STATES.waiting!, kind: "degraded", icon: <ClockIcon size={14} /> },
  ready_to_approve: { label: FILE_STATES.ready_to_approve!, kind: "active", icon: <CheckIcon size={14} /> },
  approved: { label: FILE_STATES.approved!, kind: "ok", icon: <CheckIcon size={14} /> },
  assigned: { label: TASK_STATUSES.assigned!, kind: "cancelled", icon: <ClockIcon size={14} /> },
  in_progress: { label: TASK_STATUSES.in_progress!, kind: "active", icon: <DotIcon size={14} /> },
  blocked: { label: TASK_STATUSES.blocked!, kind: "down", icon: <BlockIcon size={14} /> },
  escalated: { label: TASK_STATUSES.escalated!, kind: "degraded", icon: <AlertIcon size={14} /> },
  submitted: { label: COMMISSION_STATUSES.submitted!, kind: "degraded", icon: <ClockIcon size={14} /> },
  payouts_generated: { label: COMMISSION_STATUSES.payouts_generated!, kind: "active", icon: <DotIcon size={14} /> },
  paid: { label: COMMISSION_STATUSES.paid!, kind: "ok", icon: <CheckIcon size={14} /> },
  generated: { label: PAYOUT_STATUSES.generated!, kind: "active", icon: <DotIcon size={14} /> },
  done: { label: TASK_STATUSES.done!, kind: "ok", icon: <CheckIcon size={14} /> },
};

/** A status of an agent, license, listing, offer, checklist item, compliance file or partner task: an icon and a word, never colour alone. */
export function StatusChip({ status }: { status: string }) {
  const known = STATUSES[status];
  return (
    <Chip kind={known?.kind ?? "cancelled"}>
      <span className="inline-flex items-center gap-1">
        {known?.icon}
        {known?.label ?? status}
      </span>
    </Chip>
  );
}
