import { useRef } from "react";
import { api, type ClosingReadiness } from "../api";
import { plural } from "../format";
import { useLoad } from "../useLoad";
import { CheckIcon, ClockIcon } from "./icons";
import { Button, Card, noticeClass } from "./ui";

/** The three things closing needs, as "done or not" and words. */
function needs({ openMilestones, documentsApproved, openTasks, totalTasks }: ClosingReadiness): [boolean, string][] {
  const stillOpen = (titles: string[], one: string) => `${plural(titles.length, one)} still open: ${titles.join(", ")}`;
  const noTasksOpen = totalTasks === 0 ? "No partner tasks" : "All partner tasks are done";
  return [
    [openMilestones.length === 0, openMilestones.length === 0 ? "All other milestones are done" : stillOpen(openMilestones, "milestone")],
    [documentsApproved, documentsApproved ? "The compliance file is approved" : "The compliance file is not approved yet"],
    [openTasks.length === 0, openTasks.length === 0 ? noTasksOpen : stillOpen(openTasks, "partner task")],
  ];
}

/** What an active transaction still needs before its Closing milestone can be done (ADR-013). A new reloadKey checks again. */
export function ClosingSection({ transactionId, reloadKey }: { transactionId: string; reloadKey: number }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, error, loading, reload } = useLoad(`${transactionId} ${reloadKey}`, () => api.closingReadiness(transactionId));
  const ready = data?.ready === true && error === undefined;
  return (
    <section aria-labelledby="closing-heading">
      <Card>
        <div className="mb-3 flex flex-wrap items-baseline gap-3">
          <h2 ref={heading} id="closing-heading" tabIndex={-1} className="text-lg font-semibold">
            Ready to close
          </h2>
          {loading && <span className="text-sm text-muted">Checking…</span>}
        </div>
        {error !== undefined && (
          <div role="alert" className={`${noticeClass("danger")} flex flex-wrap items-center justify-between gap-3`}>
            <span>Can't check right now.</span>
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
        {data && error === undefined && (
          <ul aria-labelledby="closing-heading" className="space-y-1.5 text-sm">
            {needs(data).map(([done, words]) => (
              <li key={words} className="flex gap-2">
                <span className={`mt-0.5 ${done ? "text-success-700" : "text-warning-800"}`}>{done ? <CheckIcon size={16} /> : <ClockIcon size={16} />}</span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
              </li>
            ))}
          </ul>
        )}
        <p aria-live="polite" className={ready ? `${noticeClass("success")} mt-4` : "sr-only"}>
          {ready && "Everything is done. Mark the Closing milestone done to close the sale."}
        </p>
      </Card>
    </section>
  );
}
