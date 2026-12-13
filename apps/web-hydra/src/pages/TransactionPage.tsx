import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, errorMessage, type TransactionView } from "../api";
import { Timeline } from "../components/Timeline";
import { TRANSACTION_STATUSES, formatDate, PARTY_ROLES, plural } from "../format";
import { useSession } from "../session";

function attention(overdue: number, atRisk: number): string {
  if (overdue + atRisk === 0) return "On track";
  return [overdue ? `${overdue} overdue` : "", atRisk ? `${atRisk} at risk` : ""].filter(Boolean).join(", ");
}

export function TransactionPage() {
  const { id = "" } = useParams();
  const { user } = useSession();
  const [view, setView] = useState<TransactionView>();
  const [loadError, setLoadError] = useState<Error>();
  const [actionError, setActionError] = useState<string>();
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    setView(undefined);
    setLoadError(undefined);
    api
      .transactionView(id)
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
        <h1>{notFound ? "Transaction not found" : "Could not load this transaction"}</h1>
        <p className="muted">{notFound ? "It may have been removed, or the link is wrong." : loadError.message}</p>
        <Link to="/transactions" className="btn btn--secondary">
          Back to transactions
        </Link>
      </div>
    );
  }
  if (!view) return <p className="muted">Loading transaction…</p>;

  const { transaction, flags, experiments } = view;
  const canComplete = user?.role === "coordinator" && transaction.status === "active";

  async function complete(milestoneId: string, evidence?: string) {
    setActionError(undefined);
    setNotice("");
    try {
      const updated = await api.completeMilestone(transaction.id, milestoneId, evidence);
      setView((v) => (v ? { ...v, transaction: updated } : v));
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
            <Link to="/transactions">Transactions</Link>
          </p>
          <div className="title-row">
            <h1>{transaction.propertyAddress}</h1>
            <span className={`chip chip--${transaction.status}`}>{TRANSACTION_STATUSES[transaction.status] ?? transaction.status}</span>
          </div>
        </div>
      </div>

      <dl className="facts card">
        <div>
          <dt>Office</dt>
          <dd>{transaction.office}</dd>
        </div>
        <div>
          <dt>Offer accepted</dt>
          <dd>{formatDate(transaction.acceptedDate)}</dd>
        </div>
        <div>
          <dt>Closing</dt>
          <dd>{formatDate(transaction.closingDate)}</dd>
        </div>
        <div>
          <dt>Progress</dt>
          <dd>{`${transaction.summary.done} of ${transaction.summary.total} done`}</dd>
        </div>
        <div>
          <dt>Attention</dt>
          <dd>{attention(transaction.summary.overdue, transaction.summary.atRisk)}</dd>
        </div>
      </dl>

      <div className="transaction-layout">
        <section aria-labelledby="milestones-heading" className="card">
          <div className="section-head">
            <h2 id="milestones-heading">Milestones</h2>
            <span className="muted">{plural(transaction.summary.total - transaction.summary.done, "open milestone")}</span>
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
            milestones={transaction.milestones}
            canComplete={canComplete}
            evidence={flags.milestoneEvidence === true}
            compact={experiments["timeline-layout"] === "compact"}
            onComplete={complete}
          />
        </section>

        <section aria-labelledby="parties-heading" className="card">
          <h2 id="parties-heading">Parties</h2>
          <ul className="parties">
            {transaction.parties.map((p, i) => (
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
