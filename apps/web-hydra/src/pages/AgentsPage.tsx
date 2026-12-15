import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type Agent } from "../api";
import { ListFilters, listQuery } from "../components/ListFilters";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { ButtonLink, Card, noticeClass, PageHeader } from "../components/ui";
import { AGENT_STATUSES, formatDate } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, Agent>();
const NO_ROWS: Agent[] = [];

const columns = column.columns([
  column.accessor("name", {
    header: "Name",
    cell: ({ row, getValue }) => (
      <Link to={`/agents/${row.original.id}`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("email", { header: "Email" }),
  column.accessor((a) => a.office.name, { id: "office", header: "Office" }),
  column.accessor((a) => a.license, {
    id: "license",
    header: "License",
    cell: ({ getValue }) => {
      const l = getValue();
      return (
        <span className="flex flex-col">
          <span>{`${l.state} ${l.number}`}</span>
          <span className="text-xs text-muted">{`Expires ${formatDate(l.expiresOn)}`}</span>
        </span>
      );
    },
  }),
  column.accessor("status", { header: "Agent status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor((a) => a.license.status, { id: "licenseStatus", header: "License status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

export function AgentsPage() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const canOnboard = useSession((s) => s.permissions["agent:onboard"] !== undefined);
  const { data, error, loading } = useLoad(query, () => api.listAgents(listQuery(new URLSearchParams(query))));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });
  const filtered = params.has("q") || params.has("status");

  function goTo(page: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    setParams(next);
  }

  return (
    <>
      <PageHeader
        title="Agents"
        description="Onboarded agents and their licenses."
        actions={
          canOnboard && (
            <ButtonLink to="/agents/new" variant="primary">
              Onboard agent
            </ButtonLink>
          )
        }
      />
      <ListFilters key={query} name="agents" statuses={AGENT_STATUSES} params={params} onApply={setParams} />

      {error !== undefined && <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load agents: ${errorMessage(error)}`}</p>}
      {loading && !data && <p className="text-muted">Loading agents…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{filtered ? "No agents match these filters." : "No agents yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">{`Agents, newest first, page ${data.page.page}.`}</caption>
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
