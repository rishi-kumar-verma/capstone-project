import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type Commission } from "../api";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { Button, Card, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { COMMISSION_STATUSES, formatDate, formatDollarsAndCents } from "../format";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, Commission>();
const NO_ROWS: Commission[] = [];

const columns = column.columns([
  column.accessor("propertyAddress", {
    header: "Property",
    cell: ({ row, getValue }) => (
      <Link to={`/transactions/${row.original.transactionId}`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("agentName", { header: "Agent" }),
  column.accessor((c) => c.breakdown.gross, { id: "gross", header: "Gross", cell: ({ getValue }) => formatDollarsAndCents(getValue()) }),
  column.accessor((c) => c.breakdown.agentNet, { id: "agentNet", header: "Agent net", cell: ({ getValue }) => formatDollarsAndCents(getValue()) }),
  column.accessor("status", { header: "Status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor("preparedAt", { header: "Prepared", cell: ({ getValue }) => <span className="whitespace-nowrap">{formatDate(getValue())}</span> }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

function StatusFilter({ initial, onApply }: { initial: string; onApply: (status: string) => void }) {
  const [status, setStatus] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply(status);
  };
  return (
    <form role="search" aria-label="Filter commissions" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-56">
        <label htmlFor="commissions-status" className={labelClass}>
          Status
        </label>
        <select id="commissions-status" className={inputClass()} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          {Object.entries(COMMISSION_STATUSES).map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit">Apply</Button>
    </form>
  );
}

/** The commissions of closed deals, newest first, for finance, the managing broker and (their own) agents. */
export function CommissionsPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get("status");
  const status = requested !== null && Object.hasOwn(COMMISSION_STATUSES, requested) ? requested : "";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const { data, error, loading } = useLoad(`${status} ${page}`, () => api.commissions({ status, page }));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  // A page past the last one has no rows but commissions exist: open the last page.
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
      <PageHeader title="Commissions" description="What closed deals pay, and where each commission stands." />
      <StatusFilter key={status} initial={status} onApply={(next) => setParams(next ? { status: next } : {})} />

      {error !== undefined && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the commissions: ${errorMessage(error)}`}</p>
      )}
      {loading && !data && <p className="text-muted">Loading commissions…</p>}

      {data && data.items.length === 0 && data.page.total === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{status ? "No commissions match this filter." : "No commissions yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="relative overflow-x-auto" aria-busy={loading}>
            <table className="w-full min-w-[48rem] text-sm">
              <caption className="sr-only">{`Commissions, newest first, page ${data.page.page}.`}</caption>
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
