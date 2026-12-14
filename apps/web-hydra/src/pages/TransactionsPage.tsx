import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type Milestone, type Transaction, type TransactionPage } from "../api";
import { ReadyToOpen } from "../components/ReadyToOpen";
import { Button, ButtonLink, Card, Chip, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { formatDate, TRANSACTION_STATUSES } from "../format";
import { useSession } from "../store/session";

// Sorting is client-side, on the page the server returned; paging and filters stay on the server.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text, basic: sortFn_basic },
});
const column = createColumnHelper<typeof features, Transaction>();

function nextMilestone(t: Transaction): Milestone | undefined {
  return t.milestones.find((m) => m.status !== "done");
}

const columns = column.columns([
  column.accessor("propertyAddress", {
    header: "Address",
    sortFn: "text",
    cell: ({ row, getValue }) => (
      <Link to={`/transactions/${row.original.id}`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("office", { header: "Office", sortFn: "text" }),
  column.accessor("status", {
    header: "Status",
    sortFn: "text",
    cell: ({ getValue }) => <Chip kind={getValue()}>{TRANSACTION_STATUSES[getValue()] ?? getValue()}</Chip>,
  }),
  column.accessor((t) => nextMilestone(t)?.dueDate ?? "9999-12-31", {
    id: "nextMilestone",
    header: "Next milestone",
    sortFn: "text",
    cell: ({ row }) => {
      const next = nextMilestone(row.original);
      if (!next) return <span className="text-muted">All done</span>;
      return (
        <span className="flex flex-col">
          <span>{next.title}</span>
          <span className="text-xs text-muted">Due {formatDate(next.dueDate)}</span>
        </span>
      );
    },
  }),
  column.accessor((t) => t.summary.done / Math.max(1, t.summary.total), {
    id: "progress",
    header: "Progress",
    sortFn: "basic",
    cell: ({ row }) => {
      const { done, total, atRisk, overdue } = row.original.summary;
      return (
        <span className="flex flex-col gap-1">
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="h-1.5 w-16 overflow-hidden rounded-full bg-subtle">
              <span className="block h-full rounded-full bg-brand-600" style={{ width: `${(done / Math.max(1, total)) * 100}%` }} />
            </span>
            <span>{`${done} of ${total}`}</span>
          </span>
          {(overdue > 0 || atRisk > 0) && (
            <span className="text-xs">
              {overdue > 0 && <span className="font-semibold text-danger-700">{`${overdue} overdue`}</span>}
              {overdue > 0 && atRisk > 0 && ", "}
              {atRisk > 0 && <span className="font-semibold text-warning-800">{`${atRisk} at risk`}</span>}
            </span>
          )}
        </span>
      );
    },
  }),
  column.accessor("closingDate", {
    header: "Closing date",
    sortFn: "text",
    cell: ({ getValue }) => <time dateTime={getValue()}>{formatDate(getValue())}</time>,
  }),
]);

const NO_ROWS: Transaction[] = [];

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

function SortIcon({ direction }: { direction: false | "asc" | "desc" }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false" className="shrink-0">
      <path d="M3 5l3-3 3 3" fill="none" stroke="currentColor" strokeWidth="1.5" opacity={direction === "desc" ? 0.3 : 1} />
      <path d="M3 7l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" opacity={direction === "asc" ? 0.3 : 1} />
    </svg>
  );
}

export function TransactionsPage() {
  const canCreate = useSession((s) => s.permissions["transaction:create"] !== undefined);
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);

  const [draftQ, setDraftQ] = useState(q);
  const [draftStatus, setDraftStatus] = useState(status);
  const [data, setData] = useState<TransactionPage>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    api
      .listTransactions({ q, status, page })
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [q, status, page]);

  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  function apply(e: FormEvent) {
    e.preventDefault();
    const next = new URLSearchParams();
    if (draftQ.trim()) next.set("q", draftQ.trim());
    if (draftStatus) next.set("status", draftStatus);
    setParams(next);
  }

  function goTo(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(nextPage));
    setParams(next);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.page.total / data.page.pageSize)) : 1;
  const filtered = Boolean(q || status);
  const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

  return (
    <>
      <PageHeader
        title="Transactions"
        description="Every accepted offer and where it stands."
        actions={
          canCreate && (
            <ButtonLink to="/transactions/new" variant="primary">
              New transaction
            </ButtonLink>
          )
        }
      />
      {canCreate && <ReadyToOpen />}

      <form role="search" onSubmit={apply} className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1 sm:max-w-sm">
          <label htmlFor="transaction-search" className={labelClass}>
            Search
          </label>
          <input
            id="transaction-search"
            type="search"
            className={inputClass()}
            value={draftQ}
            placeholder="Address or office"
            onChange={(e) => setDraftQ(e.target.value)}
          />
        </div>
        <div className="w-44">
          <label htmlFor="transaction-status" className={labelClass}>
            Status
          </label>
          <select id="transaction-status" className={inputClass()} value={draftStatus} onChange={(e) => setDraftStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(TRANSACTION_STATUSES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit">Apply</Button>
      </form>

      {error && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>
          {error}
        </p>
      )}

      {loading && !data && <p className="text-muted">Loading transactions…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{filtered ? "No transactions match these filters." : "No transactions yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">Transactions, page {data.page.page}. Column headers with buttons sort this page.</caption>
              <thead className="border-b border-line bg-canvas">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => {
                      const sorted = header.column.getIsSorted();
                      return (
                        <th key={header.id} scope="col" className={th} aria-sort={sorted ? ARIA_SORT[sorted] : undefined}>
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="-mx-1 inline-flex min-h-8 items-center gap-1 rounded px-1 uppercase hover:text-ink pointer-coarse:min-h-11"
                          >
                            <table.FlexRender header={header} />
                            <SortIcon direction={sorted} />
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-line">
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-top">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
            <span className="text-muted">{`Page ${data.page.page} of ${totalPages}`}</span>
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={data.page.page <= 1 || loading}
                onClick={() => goTo(data.page.page - 1)}
                aria-label="Previous page"
              >
                Previous
              </Button>
              <Button
                size="sm"
                disabled={data.page.page >= totalPages || loading}
                onClick={() => goTo(data.page.page + 1)}
                aria-label="Next page"
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
