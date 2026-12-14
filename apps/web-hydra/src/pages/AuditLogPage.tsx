import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { Fragment, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { AUDIT_ACTIONS, DEMO_DIRECTORY } from "@brokerflow/api-contracts";
import { api, errorMessage, type AuditEntry, type AuditPage } from "../api";
import { actionLabel, EventTime, OutcomeBadge } from "../audit-format";
import { Button, Card, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { roleLabel } from "../format";

const FILTERS = ["actor", "action", "outcome", "from", "to"] as const;
type Filters = Record<(typeof FILTERS)[number], string>;
const NO_FILTERS: Filters = { actor: "", action: "", outcome: "", from: "", to: "" };
const readFilters = (params: URLSearchParams): Filters =>
  Object.fromEntries(FILTERS.map((key) => [key, params.get(key) ?? ""])) as Filters;

const OUTCOMES = [
  ["success", "Success"],
  ["denied", "Denied"],
  ["failure", "Failure"],
] as const;

// The server returns events newest first, a page at a time: the table only renders them.
const features = tableFeatures({});
const column = createColumnHelper<typeof features, AuditEntry>();
const NO_ROWS: AuditEntry[] = [];

function Resource({ entry }: { entry: AuditEntry }) {
  const id = entry.resourceId;
  if (entry.resourceType === "transaction" && id) {
    return <Link to={`/transactions/${id}`}>{entry.details.address ?? `Transaction ${id.slice(0, 8)}`}</Link>;
  }
  if (entry.resourceType === "listing" && id) {
    return <Link to={`/listings/${id}`}>{entry.details.address ?? `Listing ${id.slice(0, 8)}`}</Link>;
  }
  if (entry.resourceType === "agent" && id) {
    return <Link to={`/agents/${id}`}>{entry.details.name ?? `Agent ${id.slice(0, 8)}`}</Link>;
  }
  return <span>{entry.resourceType}</span>;
}

function Details({ details }: { details: Record<string, string> }) {
  const entries = Object.entries(details).filter(([key]) => key !== "milestoneId");
  if (entries.length === 0) return <span className="text-muted">—</span>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-xs">
      {entries.map(([key, value]) => (
        <Fragment key={key}>
          <dt className="text-muted">{key}</dt>
          <dd className="break-words">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

const columns = column.columns([
  column.accessor("occurredAt", { header: "Time", cell: ({ getValue }) => <EventTime value={getValue()} className="whitespace-nowrap" /> }),
  column.accessor("actorName", { header: "User" }),
  column.accessor("role", {
    header: "Role",
    cell: ({ getValue }) => {
      const role = getValue();
      return role ? roleLabel(role) : <span className="text-muted">—</span>;
    },
  }),
  column.accessor("action", { header: "Action", cell: ({ getValue }) => <span title={getValue()}>{actionLabel(getValue())}</span> }),
  column.accessor("resourceType", { id: "resource", header: "Resource", cell: ({ row }) => <Resource entry={row.original} /> }),
  column.accessor("outcome", { header: "Outcome", cell: ({ getValue }) => <OutcomeBadge outcome={getValue()} /> }),
  column.accessor((entry) => entry.details, { id: "details", header: "Details", cell: ({ getValue }) => <Details details={getValue()} /> }),
]);

/** The filter row. It is keyed by the URL, so going back and forward shows the filters in use. */
function AuditFilters({ initial, onApply }: { initial: Filters; onApply: (filters: Filters) => void }) {
  const [draft, setDraft] = useState(initial);
  const set = (key: keyof Filters) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((current) => ({ ...current, [key]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply(draft);
  };
  return (
    <form role="search" aria-label="Filter the audit log" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-48">
        <label htmlFor="audit-actor" className={labelClass}>
          User
        </label>
        <select id="audit-actor" className={inputClass()} value={draft.actor} onChange={set("actor")}>
          <option value="">All users</option>
          {DEMO_DIRECTORY.map((u) => (
            <option key={u.username} value={`u-${u.username}`}>
              {u.name}
            </option>
          ))}
        </select>
      </div>
      <div className="w-52">
        <label htmlFor="audit-action" className={labelClass}>
          Action
        </label>
        <select id="audit-action" className={inputClass()} value={draft.action} onChange={set("action")}>
          <option value="">All actions</option>
          {AUDIT_ACTIONS.map((action) => (
            <option key={action} value={action}>
              {actionLabel(action)}
            </option>
          ))}
        </select>
      </div>
      <div className="w-36">
        <label htmlFor="audit-outcome" className={labelClass}>
          Outcome
        </label>
        <select id="audit-outcome" className={inputClass()} value={draft.outcome} onChange={set("outcome")}>
          <option value="">All outcomes</option>
          {OUTCOMES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="w-40">
        <label htmlFor="audit-from" className={labelClass}>
          From
        </label>
        <input id="audit-from" type="date" className={inputClass()} value={draft.from} onChange={set("from")} />
      </div>
      <div className="w-40">
        <label htmlFor="audit-to" className={labelClass}>
          To
        </label>
        <input id="audit-to" type="date" className={inputClass()} value={draft.to} onChange={set("to")} />
      </div>
      <Button type="submit" variant="primary">
        Apply
      </Button>
      <Button onClick={() => onApply(NO_FILTERS)}>Clear</Button>
    </form>
  );
}

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const [data, setData] = useState<AuditPage>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const current = new URLSearchParams(query);
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    api
      .auditLog({ ...readFilters(current), page: Number(current.get("page")) || 1 })
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query]);

  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  function apply(filters: Filters) {
    const next = new URLSearchParams();
    for (const key of FILTERS) if (filters[key]) next.set(key, filters[key]);
    setParams(next);
  }

  function goTo(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(nextPage));
    setParams(next);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.page.total / data.page.pageSize)) : 1;
  const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

  return (
    <>
      <PageHeader title="Audit log" description="Every change, sign-in and refused request, newest first." />
      <AuditFilters key={query} initial={readFilters(params)} onApply={apply} />

      {error && <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the audit log: ${error}`}</p>}
      {loading && !data && <p className="text-muted">Loading audit log…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>No events match these filters.</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">{`Audit events, newest first, page ${data.page.page} of ${totalPages}.`}</caption>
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
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
            <span className="text-muted">{`Page ${data.page.page} of ${totalPages}`}</span>
            <div className="flex gap-2">
              <Button size="sm" disabled={data.page.page <= 1 || loading} onClick={() => goTo(data.page.page - 1)} aria-label="Previous page">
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
