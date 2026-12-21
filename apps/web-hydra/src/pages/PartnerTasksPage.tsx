import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type PartnerTask } from "../api";
import { EventTime } from "../audit-format";
import { HealthBadge } from "../components/HealthBadge";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { Button, Card, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { PARTNER_TYPES, TASK_HEALTH } from "../format";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, PartnerTask>();
const NO_ROWS: PartnerTask[] = [];

const columns = column.columns([
  column.accessor("address", {
    header: "Address",
    cell: ({ row, getValue }) => (
      <Link to={`/transactions/${row.original.transactionId}#partner-tasks`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("title", { header: "Task" }),
  column.accessor("partnerType", { header: "Partner", cell: ({ getValue }) => PARTNER_TYPES[getValue()] }),
  column.accessor("company", { header: "Company" }),
  column.accessor("dueAt", { header: "Due", cell: ({ getValue }) => <EventTime value={getValue()} className="whitespace-nowrap" /> }),
  column.accessor("status", { header: "Status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor("health", { header: "Health", cell: ({ getValue }) => <HealthBadge health={getValue()} /> }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

interface Filters {
  partnerType: string;
  health: string;
}

/** A filter's value from the URL; one that doesn't exist counts as no filter. */
function known(value: string | null, labels: Record<string, string>): string {
  return value !== null && Object.hasOwn(labels, value) ? value : "";
}

function TaskFilters({ initial, onApply }: { initial: Filters; onApply: (filters: Filters) => void }) {
  const [filters, setFilters] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply(filters);
  };
  const select = (name: keyof Filters, label: string, labels: Record<string, string>) => (
    <div className="w-44">
      <label htmlFor={`tasks-${name}`} className={labelClass}>
        {label}
      </label>
      <select
        id={`tasks-${name}`}
        className={inputClass()}
        value={filters[name]}
        onChange={(e) => setFilters((current) => ({ ...current, [name]: e.target.value }))}
      >
        <option value="">All</option>
        {Object.entries(labels).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form role="search" aria-label="Filter partner tasks" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      {select("partnerType", "Partner type", PARTNER_TYPES)}
      {select("health", "Health", TASK_HEALTH)}
      <Button type="submit">Apply</Button>
    </form>
  );
}

/** What outside partners still have to do, across transactions, soonest due first. */
export function PartnerTasksPage() {
  const [params, setParams] = useSearchParams();
  const partnerType = known(params.get("partnerType"), PARTNER_TYPES);
  const health = known(params.get("health"), TASK_HEALTH);
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const { data, error, loading } = useLoad(`${partnerType} ${health} ${page}`, () => api.openPartnerTasks({ partnerType, health, page }));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  // A page past the last one has no rows but tasks exist: open the last page the answer's total gives.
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

  /** The URL names only the filters in use, and a new filter starts at the first page. */
  function apply(filters: Filters) {
    setParams(Object.entries(filters).filter(([, value]) => value));
  }

  return (
    <>
      <PageHeader title="Partner tasks" description="What outside partners still have to do, soonest due first." />
      {/* Keyed by the filters, so that going back and forward shows the ones in use. */}
      <TaskFilters key={`${partnerType} ${health}`} initial={{ partnerType, health }} onApply={apply} />

      {error !== undefined && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the partner tasks: ${errorMessage(error)}`}</p>
      )}
      {loading && !data && <p className="text-muted">Loading partner tasks…</p>}

      {data && data.items.length === 0 && data.page.total === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{partnerType || health ? "No open tasks match these filters." : "No partner tasks are open right now."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full min-w-[60rem] text-sm">
              <caption className="sr-only">{`Open partner tasks, soonest due first, page ${data.page.page}.`}</caption>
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
