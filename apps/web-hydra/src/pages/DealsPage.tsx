import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type DealList } from "../api";
import { DEAL_STATUSES, formatDate } from "../format";
import { useSession } from "../session";

export function DealsPage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);

  const [draftQ, setDraftQ] = useState(q);
  const [draftStatus, setDraftStatus] = useState(status);
  const [data, setData] = useState<DealList>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    api
      .listDeals({ q, status, page })
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [q, status, page]);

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

  return (
    <>
      <div className="page__header">
        <div>
          <h1>Deals</h1>
          <p className="muted">Every accepted offer and where it stands.</p>
        </div>
        {user?.role === "coordinator" && (
          <Link to="/deals/new" className="btn btn--primary">
            New deal
          </Link>
        )}
      </div>

      <form className="filters" role="search" onSubmit={apply}>
        <div className="field field--inline">
          <label htmlFor="deal-search">Search</label>
          <input
            id="deal-search"
            type="search"
            value={draftQ}
            placeholder="Address or office"
            onChange={(e) => setDraftQ(e.target.value)}
          />
        </div>
        <div className="field field--inline">
          <label htmlFor="deal-status">Status</label>
          <select id="deal-status" value={draftStatus} onChange={(e) => setDraftStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(DEAL_STATUSES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="btn btn--secondary">
          Apply
        </button>
      </form>

      {error && (
        <p role="alert" className="notice notice--error">
          {error}
        </p>
      )}

      {loading && !data && <p className="muted">Loading deals…</p>}

      {data && data.items.length === 0 && (
        <div className="empty">
          <p>{filtered ? "No deals match these filters." : "No deals yet."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <div className="card card--flush" aria-busy={loading}>
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">Deals, page {data.page.page}</caption>
              <thead>
                <tr>
                  <th scope="col">Property</th>
                  <th scope="col" className="col-optional">
                    Office
                  </th>
                  <th scope="col">Closing</th>
                  <th scope="col">Status</th>
                  <th scope="col">Progress</th>
                  <th scope="col">Attention</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link to={`/deals/${d.id}`} className="table__primary">
                        {d.propertyAddress}
                      </Link>
                    </td>
                    <td className="col-optional">{d.office}</td>
                    <td>
                      <time dateTime={d.closingDate}>{formatDate(d.closingDate)}</time>
                    </td>
                    <td>
                      <span className={`chip chip--${d.status}`}>{DEAL_STATUSES[d.status] ?? d.status}</span>
                    </td>
                    <td>
                      <span className="progress-cell">
                        <span className="progress" aria-hidden="true">
                          <span style={{ width: `${(d.summary.done / Math.max(1, d.summary.total)) * 100}%` }} />
                        </span>
                        <span>{`${d.summary.done} of ${d.summary.total}`}</span>
                      </span>
                    </td>
                    <td>
                      <span className="attention">
                        {d.summary.overdue > 0 && (
                          <span className="text-danger">{`${d.summary.overdue} overdue`}</span>
                        )}
                        {d.summary.atRisk > 0 && <span className="text-warning">{`${d.summary.atRisk} at risk`}</span>}
                        {d.summary.overdue === 0 && d.summary.atRisk === 0 && <span className="muted">On track</span>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span>{`Page ${data.page.page} of ${totalPages}`}</span>
            <div className="pager__buttons">
              <button
                type="button"
                className="btn btn--secondary btn--small"
                disabled={data.page.page <= 1 || loading}
                onClick={() => goTo(data.page.page - 1)}
                aria-label="Previous page"
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--small"
                disabled={data.page.page >= totalPages || loading}
                onClick={() => goTo(data.page.page + 1)}
                aria-label="Next page"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
