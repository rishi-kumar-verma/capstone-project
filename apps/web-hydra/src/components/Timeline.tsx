import { useId, useState } from "react";
import type { Milestone } from "../api";
import { formatDate, roleLabel } from "../format";
import { HealthBadge } from "./HealthBadge";
import { Button, inputClass, labelClass } from "./ui";

export interface TimelineProps {
  milestones: Milestone[];
  canComplete: boolean;
  /** Ask for optional evidence before completing (feature flag `milestoneEvidence`). */
  evidence?: boolean;
  /** Denser rows (experiment `timeline-layout=compact`). */
  compact?: boolean;
  onComplete(milestoneId: string, evidence?: string): Promise<void> | void;
}

const MARKERS: Record<string, string> = {
  complete: "bg-success-700 border-success-700",
  at_risk: "bg-white border-warning-800",
  overdue: "bg-white border-danger-700",
  on_track: "bg-white border-accent-700",
};

export function Timeline({ milestones, canComplete, evidence = false, compact = false, onComplete }: TimelineProps) {
  const byType = new Map(milestones.map((m) => [m.type, m]));
  return (
    <ol aria-label="Milestones" data-layout={compact ? "compact" : "comfortable"} className="relative">
      {milestones.map((m, index) => {
        const waitingOn = m.dependsOn
          .map((type) => byType.get(type))
          .filter((dep): dep is Milestone => !!dep && dep.status !== "done")
          .map((dep) => dep.title);
        const dependsOn = m.dependsOn.map((type) => byType.get(type)?.title ?? type);
        return (
          <TimelineItem
            key={m.id}
            milestone={m}
            last={index === milestones.length - 1}
            dependsOn={dependsOn}
            waitingOn={waitingOn}
            canComplete={canComplete}
            evidence={evidence}
            compact={compact}
            onComplete={onComplete}
          />
        );
      })}
    </ol>
  );
}

interface ItemProps {
  milestone: Milestone;
  last: boolean;
  dependsOn: string[];
  waitingOn: string[];
  canComplete: boolean;
  evidence: boolean;
  compact: boolean;
  onComplete: TimelineProps["onComplete"];
}

function TimelineItem({ milestone: m, last, dependsOn, waitingOn, canComplete, evidence, compact, onComplete }: ItemProps) {
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const done = m.status === "done";
  const blocked = waitingOn.length > 0;

  async function complete(value?: string) {
    setPending(true);
    try {
      await onComplete(m.id, value);
      setConfirming(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <li className={`relative pl-8 ${compact ? "pb-3" : "pb-5"} last:pb-0`}>
      {!last && <span aria-hidden="true" className="absolute left-[7px] top-5 bottom-0 w-0.5 bg-line" />}
      <span
        aria-hidden="true"
        className={`absolute left-0 top-1 size-4 rounded-full border-[3px] ${MARKERS[m.health] ?? MARKERS.on_track}`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[0.9375rem] font-semibold">{m.title}</h3>
        <HealthBadge health={m.health} />
      </div>
      <dl className={`mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm ${compact ? "" : "mt-1.5"}`}>
        <div className="flex gap-1.5">
          <dt className="text-muted">Due</dt>
          <dd>
            <time dateTime={m.dueDate}>{formatDate(m.dueDate)}</time>
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-muted">Owner</dt>
          <dd>{roleLabel(m.ownerRole)}</dd>
        </div>
        {dependsOn.length > 0 && (
          <div className="flex gap-1.5">
            <dt className="text-muted">After</dt>
            <dd>{dependsOn.join(", ")}</dd>
          </div>
        )}
      </dl>

      {done && (
        <p className="mt-1.5 text-sm text-success-700">
          Completed {formatDate(m.completedAt)}
          {m.evidence ? ` · Evidence: ${m.evidence}` : ""}
        </p>
      )}

      {!done && canComplete && !confirming && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            disabled={blocked || pending}
            aria-describedby={blocked ? `${id}-reason` : undefined}
            onClick={() => (evidence ? setConfirming(true) : void complete())}
          >
            {pending ? "Saving…" : "Mark done"}
            <span className="sr-only"> — {m.title}</span>
          </Button>
          {blocked && (
            <p id={`${id}-reason`} className="text-sm text-muted">
              Waiting on {waitingOn.join(", ")}
            </p>
          )}
        </div>
      )}

      {!done && canComplete && confirming && (
        <form
          className="mt-2 max-w-md rounded-md border border-line bg-canvas p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void complete(note.trim() || undefined);
          }}
        >
          <label htmlFor={`${id}-evidence`} className={labelClass}>
            Evidence (optional)
          </label>
          <input
            id={`${id}-evidence`}
            className={inputClass()}
            value={note}
            maxLength={2000}
            placeholder="e.g. Inspection report received"
            onChange={(e) => setNote(e.target.value)}
            autoFocus
          />
          <div className="mt-2 flex gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={pending}>
              {pending ? "Saving…" : "Confirm"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}
