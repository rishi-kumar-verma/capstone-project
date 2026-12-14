import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AuditEntry } from "../api";
import { ActivitySentence, EventTime, OutcomeBadge } from "../audit-format";
import { Button, Card, noticeClass } from "./ui";

const PAGE_SIZE = 20;

/** A transaction's audit trail, newest first (ADR-009). A new reloadKey reloads the first page. */
export function ActivitySection({ transactionId, reloadKey = 0 }: { transactionId: string; reloadKey?: number }) {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const latest = useRef(0);

  const load = useCallback(
    async (nextPage: number) => {
      const call = ++latest.current;
      setStatus("loading");
      try {
        const result = await api.transactionActivity(transactionId, nextPage, PAGE_SIZE);
        if (call !== latest.current) return;
        setItems((current) => (nextPage === 1 ? result.items : [...current, ...result.items]));
        setTotal(result.page.total);
        setPage(nextPage);
        setStatus("ready");
      } catch {
        if (call === latest.current) setStatus("error");
      }
    },
    [transactionId],
  );

  useEffect(() => {
    void load(1);
  }, [load, reloadKey]);

  return (
    <section aria-labelledby="activity-heading">
      <Card>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="activity-heading" className="text-lg font-semibold">
            Activity
          </h2>
          <Button size="sm" onClick={() => void load(1)} disabled={status === "loading"}>
            Refresh
          </Button>
        </div>
        {status === "error" && (
          <div role="alert" className={`${noticeClass("danger")} mb-3 flex flex-wrap items-center justify-between gap-3`}>
            <span>Activity isn't available right now.</span>
            <Button size="sm" onClick={() => void load(1)}>
              Retry
            </Button>
          </div>
        )}
        {status === "loading" && items.length === 0 && <p className="text-sm text-muted">Loading activity…</p>}
        {status === "ready" && items.length === 0 && <p className="text-sm text-muted">No activity yet.</p>}
        {items.length > 0 && (
          <ol aria-label="Activity" className="divide-y divide-line">
            {items.map((entry) => (
              <li key={entry.eventId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0">
                <ActivitySentence entry={entry} />
                {entry.outcome !== "success" && <OutcomeBadge outcome={entry.outcome} />}
                {/* On a phone the time wraps to its own line: no separator to start it. */}
                <span aria-hidden="true" className="hidden text-muted sm:inline">
                  ·
                </span>
                <EventTime value={entry.occurredAt} className="text-xs text-muted" />
              </li>
            ))}
          </ol>
        )}
        {items.length < total && status !== "error" && (
          <Button size="sm" className="mt-3" onClick={() => void load(page + 1)} disabled={status === "loading"}>
            Show more
          </Button>
        )}
      </Card>
    </section>
  );
}
