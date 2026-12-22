import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { api, type PartnerTask } from "../api";
import { useSession } from "../store/session";
import { useChanges } from "../useChanges";
import { useLoad } from "../useLoad";
import { AssignTaskForm } from "./AssignTaskForm";
import { PartnerTaskItem } from "./PartnerTaskItem";
import { Button, Card, noticeClass } from "./ui";

const HEADING = "partner-tasks-heading";

/** The list with a task's new state in it. A new task goes last: the oldest is first. */
function withTask(tasks: PartnerTask[], task: PartnerTask): PartnerTask[] {
  return tasks.some((t) => t.id === task.id) ? tasks.map((t) => (t.id === task.id ? task : t)) : [...tasks, task];
}

interface PartnerTasksSectionProps {
  transactionId: string;
  /** Tasks are assigned on an active transaction only. One left open on a closed transaction can still be finished. */
  active: boolean;
  /** Called after each change. Its audit event arrives a little later. */
  onChanged: () => void;
}

/** What outside partners do for a transaction, and how far they are (ADR-013). It loads on its own. */
export function PartnerTasksSection({ transactionId, active, onChanged }: PartnerTasksSectionProps) {
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { hash } = useLocation();
  const mayManage = useSession((s) => s.permissions["partner:manage"] !== undefined);
  const { data, error, loading, reload, replace } = useLoad(transactionId, () => api.partnerTasks(transactionId));
  const tasks = data?.items;
  const { running, notice, problem, change } = useChanges<PartnerTask>({
    headingId: HEADING,
    show: (task) => replace({ items: withTask(tasks ?? [], task) }),
    refresh: async () => replace(await api.partnerTasks(transactionId)),
    onChanged,
  });
  const [assigning, setAssigning] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const busy = running !== undefined;

  // The list of open tasks links here. The section has its full height only once it is loaded.
  const shown = tasks !== undefined;
  useEffect(() => {
    if (shown && hash === "#partner-tasks") section.current?.scrollIntoView();
  }, [shown, hash]);

  return (
    <section ref={section} id="partner-tasks" aria-labelledby={HEADING} className="scroll-mt-18 lg:scroll-mt-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 ref={heading} id={HEADING} tabIndex={-1} className="text-lg font-semibold">
            Partner tasks
          </h2>
          {tasks && mayManage && active && !assigning && (
            <Button
              size="sm"
              disabled={busy}
              // Cancelling the form brings this button back: it gets the focus back too.
              autoFocus={cancelled}
              onClick={() => {
                setCancelled(false);
                setAssigning(true);
              }}
            >
              Assign task
            </Button>
          )}
        </div>

        <p aria-live="polite" className={notice ? `${noticeClass("success")} mb-4` : "sr-only"}>
          {notice}
        </p>
        {error !== undefined && (
          <div role="alert" className={`${noticeClass("danger")} flex flex-wrap items-center justify-between gap-3`}>
            <span>Partner tasks aren't available right now.</span>
            <Button
              size="sm"
              onClick={() => {
                // Retrying removes this button.
                heading.current?.focus();
                reload();
              }}
            >
              Retry
            </Button>
          </div>
        )}
        {!tasks && loading && <p className="text-sm text-muted">Loading partner tasks…</p>}

        {assigning && active && (
          <AssignTaskForm
            transactionId={transactionId}
            busy={busy}
            onChange={change}
            onAssigned={() => setAssigning(false)}
            onCancel={() => {
              setCancelled(true);
              setAssigning(false);
            }}
          />
        )}

        {tasks?.length === 0 && <p className="text-sm text-muted">No partner tasks yet.</p>}
        {tasks && tasks.length > 0 && (
          <ul aria-labelledby={HEADING} className="divide-y divide-line">
            {tasks.map((task) => (
              <PartnerTaskItem
                key={task.id}
                task={task}
                mayManage={mayManage}
                busy={busy}
                saving={running?.item === task.id}
                problem={problem?.item === task.id ? problem.message : undefined}
                onChange={change}
              />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
