import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type ComplianceFileSummary } from "../api";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { Button, Card, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { FILE_STATES, formatDate } from "../format";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, ComplianceFileSummary>();
const NO_ROWS: ComplianceFileSummary[] = [];

/** "2 to review, 3 of 6 accepted" */
function progress({ readyItems, acceptedItems, totalItems }: ComplianceFileSummary): string {
  const accepted = `${acceptedItems} of ${totalItems} accepted`;
  return readyItems > 0 ? `${readyItems} to review, ${accepted}` : accepted;
}

const columns = column.columns([
  column.accessor("address", {
    header: "Address",
    cell: ({ row, getValue }) => (
      <Link to={`/transactions/${row.original.transactionId}#documents`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("closingDate", { header: "Closing", cell: ({ getValue }) => formatDate(getValue()) }),
  column.accessor("state", { header: "State", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor(progress, { id: "progress", header: "Progress" }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

/** The URL names every state but the default, so that /compliance opens on the reviewer's work. */
const DEFAULT_STATE = "needs_review";
const ALL = "all";
/** The values the URL may hold; anything else counts as the default. */
const STATES = [ALL, ...Object.keys(FILE_STATES)];
const EMPTY: Record<string, string> = {
  [DEFAULT_STATE]: "Nothing needs review right now.",
  [ALL]: "No checklist has been generated yet.",
};

function StateFilter({ initial, onApply }: { initial: string; onApply: (state: string) => void }) {
  const [state, setState] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply(state);
  };
  return (
    <form role="search" aria-label="Filter compliance files" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-52">
        <label htmlFor="compliance-state" className={labelClass}>
          State
        </label>
        <select id="compliance-state" className={inputClass()} value={state} onChange={(e) => setState(e.target.value)}>
          <option value={ALL}>All</option>
          {Object.entries(FILE_STATES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit">Apply</Button>
    </form>
  );
}

/** Demo step 13: the files whose checklist is generated, soonest closing first. */
export function ComplianceReviewsPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("state") ?? "";
  const state = STATES.includes(requested) ? requested : DEFAULT_STATE;
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const { data, error, loading } = useLoad(`${state} ${page}`, () => api.complianceFiles({ state: state === ALL ? undefined : state, page }));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  // A page past the last one has no rows but files exist: open the last page the answer's total gives.
  // Each step goes to a smaller page number, so it ends even if the total changes between answers.
  const lastPage = data && data.page.total > 0 ? Math.ceil(data.page.total / data.page.pageSize) : undefined;
  const pastEnd = data !== undefined && data.items.length === 0 && lastPage !== undefined && lastPage < page;
  useEffect(() => {
    if (!pastEnd) return;
    const next = new URLSearchParams(params);
    next.set("page", String(lastPage));
    setParams(next, { replace: true });
  }, [pastEnd, lastPage, params, setParams]);

  function goTo(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(nextPage));
    setParams(next);
  }

  return (
    <>
      <PageHeader title="Compliance reviews" description="Transactions with a checklist, soonest closing first." />
      {/* Keyed by the state, so that going back and forward shows the filter in use. */}
      <StateFilter key={state} initial={state} onApply={(next) => setParams({ state: next })} />

      {error !== undefined && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the compliance files: ${errorMessage(error)}`}</p>
      )}
      {loading && !data && <p className="text-muted">Loading compliance files…</p>}

      {data && data.items.length === 0 && data.page.total === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{EMPTY[state] ?? "No files are in this state."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full min-w-[42rem] text-sm">
              <caption className="sr-only">{`Compliance files, soonest closing first, page ${data.page.page}.`}</caption>
              <thead className="border-b border-line bg-canvas">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => (
                      <th key={header.id} scope="col" className={th}>
                        <table.FlexRender header={header} />
                      </th>
                    ))}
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
          <Pager page={data.page} loading={loading} onPage={goTo} />
        </Card>
      )}
    </>
  );
}
