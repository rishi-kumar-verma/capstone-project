import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type Listing } from "../api";
import { ListFilters, listQuery } from "../components/ListFilters";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { ButtonLink, Card, noticeClass, PageHeader } from "../components/ui";
import { addressLine, formatDollars, LISTING_STATUSES } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, Listing>();
const NO_ROWS: Listing[] = [];

const columns = column.columns([
  column.accessor((l) => addressLine(l.property), {
    id: "address",
    header: "Address",
    cell: ({ row, getValue }) => (
      <Link to={`/listings/${row.original.id}`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("listPrice", { header: "Asking price", cell: ({ getValue }) => formatDollars(getValue()) }),
  column.accessor("status", { header: "Status", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor((l) => l.agent.name, { id: "agent", header: "Listing agent" }),
  column.accessor("offerCount", { header: "Offers" }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

export function ListingsPage() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const canWrite = useSession((s) => s.permissions["listing:write"] !== undefined);
  const own = useSession((s) => s.permissions["listing:read"] === "own");
  const { data, error, loading } = useLoad(query, () => api.listListings(listQuery(new URLSearchParams(query))));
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
        title="Listings"
        description={own ? "Your listings and the offers on them." : "Listings and the offers on them."}
        actions={
          canWrite && (
            <ButtonLink to="/listings/new" variant="primary">
              Register property
            </ButtonLink>
          )
        }
      />
      <ListFilters key={query} name="listings" statuses={LISTING_STATUSES} params={params} onApply={setParams} />

      {error !== undefined && <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load listings: ${errorMessage(error)}`}</p>}
      {loading && !data && <p className="text-muted">Loading listings…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{filtered ? "No listings match these filters." : "No listings yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">{`Listings, newest first, page ${data.page.page}.`}</caption>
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
