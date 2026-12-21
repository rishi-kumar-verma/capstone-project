import { useState } from "react";
import { api, type PartnerTask } from "../api";
import { EventTime } from "../audit-format";
import { PARTNER_TYPES, personName, TASK_STATUSES } from "../format";
import type { Change } from "../useChanges";
import { HealthBadge } from "./HealthBadge";
import { ReasonForm } from "./ReasonForm";
import { StatusChip } from "./StatusChip";
import { Button, noticeClass } from "./ui";

type OnChange = (change: Change<PartnerTask>) => Promise<boolean>;

interface PartnerTaskItemProps {
  task: PartnerTask;
  mayManage: boolean;
  /** A change is running, on any task. */
  busy: boolean;
  /** A change is running on this task. */
  saving: boolean;
  problem?: string;
  onChange: OnChange;
}

/** One partner task: who does what by when, its latest note and what can be done next. */
export function PartnerTaskItem({ task, mayManage, busy, saving, problem, onChange }: PartnerTaskItemProps) {
  const noted = task.history.find((change) => change.note);
  return (
    <li aria-labelledby={`item-${task.id}`} className="py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-1.5 text-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={`item-${task.id}`} tabIndex={-1} className="text-[0.9375rem] font-semibold">
            {task.title}
          </h3>
          <StatusChip status={task.status} />
          <HealthBadge health={task.health} />
        </div>
        <p className="text-muted">
          {`${PARTNER_TYPES[task.partnerType]} · ${task.company} · Due `}
          <EventTime value={task.dueAt} />
        </p>
        {noted && (
          <p>
            {`${TASK_STATUSES[noted.status]}: ${noted.note}`}
            <span className="text-muted">
              {` · ${personName(noted.recordedBy)}, `}
              <EventTime value={noted.recordedAt} />
            </span>
          </p>
        )}
      </div>
      {/* Keyed by the number of changes, so that a new status closes the form that was open on the old one. */}
      {mayManage && task.status !== "done" && <TaskActions key={task.history.length} task={task} busy={busy} onChange={onChange} />}
      {saving && <p className="mt-2 text-sm text-muted">Saving…</p>}
      {problem && (
        <p role="alert" className={`${noticeClass("danger")} mt-3`}>
          {problem}
        </p>
      )}
    </li>
  );
}

/** The statuses a task can be given. Blocked and escalated need a note that says why. */
const ACTIONS = [
  { status: "in_progress", label: "Start" },
  { status: "blocked", label: "Blocked", question: "What is blocking it?", submitLabel: "Mark blocked" },
  { status: "escalated", label: "Escalate", question: "Why escalate it?", submitLabel: "Escalate task" },
  { status: "done", label: "Mark done" },
] as const;
type Action = (typeof ACTIONS)[number];

function TaskActions({ task, busy, onChange }: { task: PartnerTask; busy: boolean; onChange: OnChange }) {
  const [asking, setAsking] = useState<Extract<Action, { question: string }>>();
  const [cancelled, setCancelled] = useState<Action["status"]>();

  const save = (status: Action["status"], note?: string) =>
    void onChange({
      item: task.id,
      done: `${task.title} marked ${TASK_STATUSES[status]!.toLowerCase()}`,
      run: () => api.updatePartnerTask(task.transactionId, task.id, { status, note }),
    });

  if (asking) {
    return (
      <ReasonForm
        label={asking.question}
        required
        submitLabel={asking.submitLabel}
        pending={busy}
        onSubmit={(note) => save(asking.status, note)}
        onCancel={() => {
          setCancelled(asking.status);
          setAsking(undefined);
        }}
      />
    );
  }
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {ACTIONS.filter(({ status }) => status !== task.status).map((action) => (
        <Button
          key={action.status}
          size="sm"
          aria-label={`${action.label}: ${task.title} (${task.company})`}
          disabled={busy}
          // Cancelling the form brings the buttons back: the one that opened it gets the focus back.
          autoFocus={action.status === cancelled}
          onClick={() => ("question" in action ? setAsking(action) : save(action.status))}
        >
          {action.label}
        </Button>
      ))}
    </div>
  );
}
