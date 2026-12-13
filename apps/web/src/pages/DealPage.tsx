import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, errorMessage, type DealView } from "../api";
import { Timeline } from "../components/Timeline";
import { DEAL_STATUSES, formatDate, PARTY_ROLES, plural } from "../format";
import { useSession } from "../session";

function attention(overdue: number, atRisk: number): string {
  if (overdue + atRisk === 0) return "On track";
  return [overdue ? `${overdue} overdue` : "", atRisk ? `${atRisk} at risk` : ""].filter(Boolean).join(", ");
}

export function DealPage() {
  const { id = "" } = useParams();
  const { user } = useSession();
  const [view, setView] = useState<DealView>();
  const [loadError, setLoadError] = useState<Error>();
  const [actionError, setActionError] = useState<string>();
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    setView(undefined);
    setLoadError(undefined);
    api
      .dealView(id)
      .then((v) => !cancelled && setView(v))
      .catch((err: Error) => !cancelled && setLoadError(err));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loadError) {
    const notFound = loadError instanceof ApiError && loadError.status === 404;
    return (
      <div className="empty">
        <h1>{notFound ? "Deal not found" : "Could not load this deal"}</h1>
        <p className="muted">{notFound ? "It may have been removed, or the link is wrong." : loadError.message}</p>
        <Link to="/deals" className="btn btn--secondary">
          Back to deals
        </Link>
      </div>
    );
  }
  if (!view) return <p className="muted">Loading deal…</p>;

  const { deal, flags, experiments } = view;
  const canComplete = user?.role === "coordinator" && deal.status === "active";

  async function complete(milestoneId: string, evidence?: string) {
    setActionError(undefined);
    setNotice("");
    try {
      const updated = await api.completeMilestone(deal.id, milestoneId, evidence);
      setView((v) => (v ? { ...v, deal: updated } : v));
      const title = updated.milestones.find((m) => m.id === milestoneId)?.title ?? "Milestone";
      setNotice(`${title} marked done`);
    } catch (err) {
      setActionError(errorMessage(err));
    }
  }

  return (
    <>
      <div className="page__header">
        <div>
          <p className="crumbs">
            <Link to="/deals">Deals</Link>
          </p>
          <div className="title-row">
            <h1>{deal.propertyAddress}</h1>
            <span className={`chip chip--${deal.status}`}>{DEAL_STATUSES[deal.status] ?? deal.status}</span>
          </div>
        </div>
      </div>

      <dl className="facts card">
        <div>
          <dt>Office</dt>
          <dd>{deal.office}</dd>
        </div>
        <div>
          <dt>Offer accepted</dt>
          <dd>{formatDate(deal.acceptedDate)}</dd>
        </div>
        <div>
          <dt>Closing</dt>
          <dd>{formatDate(deal.closingDate)}</dd>
        </div>
        <div>
          <dt>Progress</dt>
          <dd>{`${deal.summary.done} of ${deal.summary.total} done`}</dd>
        </div>
        <div>
          <dt>Attention</dt>
          <dd>{attention(deal.summary.overdue, deal.summary.atRisk)}</dd>
        </div>
      </dl>

      <div className="deal-layout">
        <section aria-labelledby="milestones-heading" className="card">
          <div className="section-head">
            <h2 id="milestones-heading">Milestones</h2>
            <span className="muted">{plural(deal.summary.total - deal.summary.done, "open milestone")}</span>
          </div>
          <p role="status" className={notice ? "notice notice--success" : "sr-only"}>
            {notice}
          </p>
          {actionError && (
            <p role="alert" className="notice notice--error">
              {actionError}
            </p>
          )}
          <Timeline
            milestones={deal.milestones}
            canComplete={canComplete}
            evidence={flags.milestoneEvidence === true}
            compact={experiments["timeline-layout"] === "compact"}
            onComplete={complete}
          />
        </section>

        <section aria-labelledby="parties-heading" className="card">
          <h2 id="parties-heading">Parties</h2>
          <ul className="parties">
            {deal.parties.map((p, i) => (
              <li key={`${p.role}-${i}`}>
                <span className="parties__role">{PARTY_ROLES[p.role] ?? p.role}</span>
                <span className="parties__name">{p.name}</span>
                {p.organization && <span className="muted">{p.organization}</span>}
                {p.email && (
                  <a href={`mailto:${p.email}`} className="parties__email">
                    {p.email}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
