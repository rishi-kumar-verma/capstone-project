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
  "agent.onboard": { label: "Agent onboarded", done: "onboarded", attempt: "tried to onboard" },
  "license.verify": { label: "License verified", done: "verified the license of", attempt: "tried to verify the license of" },
  "license.reject": { label: "License rejected", done: "rejected the license of", attempt: "tried to reject the license of" },
  "license.update": { label: "License corrected", done: "corrected the license of", attempt: "tried to correct the license of" },
  "listing.register": { label: "Property registered", done: "registered", attempt: "tried to register" },
  "listing.publish": { label: "Listing published", done: "published", attempt: "tried to publish" },
  "listing.sell": { label: "Listing sold", done: "marked sold", attempt: "tried to mark sold" },
  "offer.record": { label: "Offer recorded", done: "recorded an offer on", attempt: "tried to record an offer on" },
  "offer.accept": { label: "Offer accepted", done: "accepted an offer on", attempt: "tried to accept an offer on" },
  "offer.reject": { label: "Offer rejected", done: "rejected an offer on", attempt: "tried to reject an offer on" },
  "agent.read": { label: "Agents viewed", done: "viewed agents", attempt: "tried to view agents" },
  "listing.read": { label: "Listings viewed", done: "viewed listings", attempt: "tried to view listings" },
  "listing.write": { label: "Listing changed", done: "changed a listing", attempt: "tried to change a listing" },
  "document.upload": { label: "Document uploaded", done: "uploaded", attempt: "tried to upload" },
  "checklist.generate": { label: "Checklist generated", done: "generated the checklist", attempt: "tried to generate the checklist" },
  "signature.request": { label: "Signatures requested", done: "requested signatures on", attempt: "tried to request signatures on" },
  "signature.record": { label: "Signature recorded", done: "recorded a signature on", attempt: "tried to record a signature on" },
  "document.accept": { label: "Document accepted", done: "accepted", attempt: "tried to accept" },
  "document.reject": { label: "Document rejected", done: "rejected", attempt: "tried to reject" },
  "checklist.approve": { label: "Compliance file approved", done: "approved the compliance file", attempt: "tried to approve the compliance file" },
  "checklist.manage": { label: "Checklist changed", done: "changed the checklist", attempt: "tried to change the checklist" },
  "partner.assign": { label: "Partner task assigned", done: "assigned", attempt: "tried to assign" },
  "partner.update": { label: "Partner task updated", done: "updated", attempt: "tried to update" },
  "partner.manage": { label: "Partner tasks changed", done: "changed partner tasks", attempt: "tried to change partner tasks" },
  "partner.read": { label: "Partner tasks viewed", done: "viewed partner tasks", attempt: "tried to view partner tasks" },
  "commission.calculate": { label: "Commission calculated", done: "calculated the commission", attempt: "tried to calculate the commission" },
  "commission.submit": { label: "Commission submitted", done: "submitted the commission", attempt: "tried to submit the commission" },
  "commission.approve": { label: "Commission approved", done: "approved the commission", attempt: "tried to approve the commission" },
  "commission.reject": { label: "Commission rejected", done: "rejected the commission", attempt: "tried to reject the commission" },
  "payout.generate": { label: "Payouts generated", done: "generated the payouts", attempt: "tried to generate the payouts" },
  "payout.pay": { label: "Payout paid", done: "marked a payout paid", attempt: "tried to mark a payout paid" },
  "plan.create": { label: "Commission plan added", done: "added a commission plan", attempt: "tried to add a commission plan" },
  "commission.read": { label: "Commissions viewed", done: "viewed commissions", attempt: "tried to view commissions" },
  "commission.prepare": { label: "Commissions prepared", done: "prepared commissions", attempt: "tried to prepare commissions" },
  "commission.plans": { label: "Commission plans changed", done: "changed commission plans", attempt: "tried to change commission plans" },
  "compliance.review": { label: "Documents reviewed", done: "reviewed the documents", attempt: "tried to review the documents" },
};

/** Each detail an Activity row adds after its sentence. */
const EXTRAS = [
  ["evidence", "Evidence"],
  ["signer", "Signer"],
  ["reason", "Reason"],
  ["company", "Company"],
  ["status", "Status"],
  ["note", "Note"],
] as const;

/** An Activity row's extras. A failure's status is the HTTP status the gateway answered: it says nothing to the reader. */
function extrasOf({ outcome, details }: AuditEntry) {
  return EXTRAS.filter(([key]) => details[key] && (key !== "status" || outcome === "success"));
}

/** "Milestone completed"; an action this screen does not know shows as it is. */
export function actionLabel(action: string): string {
  return ACTIONS[action]?.label ?? action;
}

/** What a row's action was done to; nothing when the verb already says it. */
function objectOf({ action, details }: AuditEntry): ReactNode {
  if (action.startsWith("transaction.")) return "this transaction";
  if (action === "milestone.complete") return <strong className="font-semibold">{details.milestone ?? "a milestone"}</strong>;
  if (action === "partner.assign" || action === "partner.update") {
    return details.task ? <strong className="font-semibold">{details.task}</strong> : "a partner task";
  }
  if (!action.startsWith("document.") && !action.startsWith("signature.")) return null;
  // A failure was recorded by the gateway, which may know only the document's id.
  if (!details.item) return "a document";
  return (
    <>
      <strong className="font-semibold">{details.item}</strong>
      {details.version && ` (version ${details.version})`}
    </>
  );
}

/** One Activity row: "Casey Coordinator completed Home inspection · Evidence: …". */
export function ActivitySentence({ entry }: { entry: AuditEntry }) {
  const phrase = ACTIONS[entry.action];
  const verb = phrase ? (entry.outcome === "success" ? phrase.done : phrase.attempt) : entry.action;
  const object = objectOf(entry);
  return (
    <span>
      <strong className="font-semibold">{entry.actorName}</strong> {verb}
      {object && <> {object}</>}
      {extrasOf(entry).map(([key, label]) => (
        <span key={key} className="text-muted">
          {` · ${label}: ${entry.details[key]}`}
        </span>
      ))}
    </span>
  );
}
