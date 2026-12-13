import { useId, useState } from "react";
import type { Milestone } from "../api";
import { formatDate, roleLabel } from "../format";
import { HealthBadge } from "./HealthBadge";

export interface TimelineProps {
  milestones: Milestone[];
  canComplete: boolean;
  /** Ask for optional evidence before completing (feature flag `milestoneEvidence`). */
  evidence?: boolean;
  /** Denser rows (experiment `timeline-layout=compact`). */
  compact?: boolean;
  onComplete(milestoneId: string, evidence?: string): Promise<void> | void;
}

export function Timeline({ milestones, canComplete, evidence = false, compact = false, onComplete }: TimelineProps) {
  const byType = new Map(milestones.map((m) => [m.type, m]));
  return (
    <ol className={`timeline${compact ? " timeline--compact" : ""}`} aria-label="Milestones">
      {milestones.map((m) => {
        const waitingOn = m.dependsOn
          .map((type) => byType.get(type))
          .filter((dep): dep is Milestone => !!dep && dep.status !== "done")
          .map((dep) => dep.title);
        const dependsOn = m.dependsOn.map((type) => byType.get(type)?.title ?? type);
        return (
          <TimelineItem
            key={m.id}
            milestone={m}
            dependsOn={dependsOn}
            waitingOn={waitingOn}
            canComplete={canComplete}
            evidence={evidence}
            onComplete={onComplete}
          />
        );
      })}
    </ol>
  );
}

interface ItemProps {
  milestone: Milestone;
  dependsOn: string[];
  waitingOn: string[];
  canComplete: boolean;
  evidence: boolean;
  onComplete: TimelineProps["onComplete"];
}

function TimelineItem({ milestone: m, dependsOn, waitingOn, canComplete, evidence, onComplete }: ItemProps) {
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
    <li className={`timeline__item timeline__item--${m.health}`}>
      <span className="timeline__marker" aria-hidden="true" />
      <div className="timeline__body">
        <div className="timeline__head">
          <h3 className="timeline__title">{m.title}</h3>
          <HealthBadge health={m.health} />
        </div>
        <dl className="timeline__meta">
          <div>
            <dt>Due</dt>
            <dd>
              <time dateTime={m.dueDate}>{formatDate(m.dueDate)}</time>
            </dd>
          </div>
          <div>
            <dt>Owner</dt>
            <dd>{roleLabel(m.ownerRole)}</dd>
          </div>
          {dependsOn.length > 0 && (
            <div>
              <dt>After</dt>
              <dd>{dependsOn.join(", ")}</dd>
            </div>
          )}
        </dl>

        {done && (
          <p className="timeline__done">
            Completed {formatDate(m.completedAt)}
            {m.evidence ? ` · Evidence: ${m.evidence}` : ""}
          </p>
        )}

        {!done && canComplete && !confirming && (
          <div className="timeline__actions">
            <button
              type="button"
              className="btn btn--secondary btn--small"
              disabled={blocked || pending}
              aria-describedby={blocked ? `${id}-reason` : undefined}
              onClick={() => (evidence ? setConfirming(true) : void complete())}
            >
              {pending ? "Saving…" : "Mark done"}
              <span className="sr-only"> — {m.title}</span>
            </button>
            {blocked && (
              <p id={`${id}-reason`} className="timeline__reason">
                Waiting on {waitingOn.join(", ")}
              </p>
            )}
          </div>
        )}

        {!done && canComplete && confirming && (
          <form
            className="timeline__confirm"
            onSubmit={(e) => {
              e.preventDefault();
              void complete(note.trim() || undefined);
            }}
          >
            <label htmlFor={`${id}-evidence`}>Evidence (optional)</label>
            <input
              id={`${id}-evidence`}
              value={note}
              maxLength={500}
              placeholder="e.g. Inspection report received"
              onChange={(e) => setNote(e.target.value)}
              autoFocus
            />
            <div className="timeline__confirm-actions">
              <button type="submit" className="btn btn--primary btn--small" disabled={pending}>
                {pending ? "Saving…" : "Confirm"}
              </button>
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </li>
  );
}
