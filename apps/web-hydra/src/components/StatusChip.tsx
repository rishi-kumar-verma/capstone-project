import type { ReactNode } from "react";
import { BlockIcon, CheckIcon, ClockIcon, DotIcon, PencilIcon } from "./icons";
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
  rejected: { label: "Rejected", kind: "down", icon: <BlockIcon size={14} /> },
};

/** An agent, license, listing or offer status as an icon and a word, never colour alone. */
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
