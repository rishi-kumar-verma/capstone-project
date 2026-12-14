import type { ReactNode } from "react";
import type { AuditEntry, AuditOutcome } from "./api";
import { AlertIcon, BlockIcon, CheckIcon } from "./components/icons";
import { Chip } from "./components/ui";
import { formatDateTime } from "./format";

const OUTCOMES: Record<AuditOutcome, { label: string; kind: string; icon: ReactNode }> = {
  success: { label: "Success", kind: "ok", icon: <CheckIcon size={14} /> },
  denied: { label: "Denied", kind: "degraded", icon: <BlockIcon size={14} /> },
  failure: { label: "Failure", kind: "down", icon: <AlertIcon size={14} /> },
};

/** The outcome as an icon and a word, never colour alone. */
export function OutcomeBadge({ outcome }: { outcome: AuditOutcome }) {
  const { label, kind, icon } = OUTCOMES[outcome];
  return (
    <Chip kind={kind}>
      <span className="inline-flex items-center gap-1">
        {icon}
        {label}
      </span>
    </Chip>
  );
}

/** Short local time; the full timestamp on hover. */
export function EventTime({ value, className }: { value: string; className?: string }) {
  return (
    <time dateTime={value} title={new Date(value).toLocaleString()} className={className}>
      {formatDateTime(value)}
    </time>
  );
}

const ACTIONS: Record<string, { label: string; done: string; attempt: string }> = {
  "transaction.create": { label: "Transaction opened", done: "opened", attempt: "tried to open" },
  "milestone.complete": { label: "Milestone completed", done: "completed", attempt: "tried to complete" },
  "transaction.read": { label: "Transaction viewed", done: "viewed", attempt: "tried to view" },
  "auth.login": { label: "Signed in", done: "signed in", attempt: "tried to sign in" },
  "auth.refresh": { label: "Session refreshed", done: "refreshed the session", attempt: "tried to refresh the session" },
  "auth.logout": { label: "Signed out", done: "signed out", attempt: "tried to sign out" },
  "audit.read": { label: "Audit log opened", done: "opened the audit log", attempt: "tried to open the audit log" },
  "system.health": { label: "System status viewed", done: "viewed system status", attempt: "tried to view system status" },
};

/** "Milestone completed"; an action this screen does not know shows as it is. */
export function actionLabel(action: string): string {
  return ACTIONS[action]?.label ?? action;
}

/** One Activity row: "Casey Coordinator completed Home inspection · Evidence: …". */
export function ActivitySentence({ entry }: { entry: AuditEntry }) {
  const phrase = ACTIONS[entry.action];
  const verb = phrase ? (entry.outcome === "success" ? phrase.done : phrase.attempt) : entry.action;
  let object: ReactNode = null;
  if (entry.action === "milestone.complete") object = <strong className="font-semibold">{entry.details.milestone ?? "a milestone"}</strong>;
  else if (entry.action.startsWith("transaction.")) object = "this transaction";
  return (
    <span>
      <strong className="font-semibold">{entry.actorName}</strong> {verb}
      {object && <> {object}</>}
      {entry.details.evidence && <span className="text-muted"> · Evidence: {entry.details.evidence}</span>}
    </span>
  );
}
