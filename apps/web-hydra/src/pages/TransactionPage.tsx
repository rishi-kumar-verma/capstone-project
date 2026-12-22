import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { api, ApiError, errorMessage, type TransactionView } from "../api";
import { ActivitySection } from "../components/ActivitySection";
import { ClosingSection } from "../components/ClosingSection";
import { CommissionSection } from "../components/CommissionSection";
import { DocumentsSection } from "../components/DocumentsSection";
import { PartnerTasksSection } from "../components/PartnerTasksSection";
import { Timeline } from "../components/Timeline";
import { ButtonLink, Card, Chip, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { formatDate, PARTY_ROLES, plural, TRANSACTION_STATUSES } from "../format";
import { useSession } from "../store/session";

/** What needs attention. Only an active transaction can: a closed or cancelled one has nothing left to do. */
function attention(transaction: TransactionView["transaction"]): string {
  if (transaction.status !== "active") return `None, transaction ${transaction.status}`;
  const { overdue, atRisk } = transaction.summary;
  if (overdue + atRisk === 0) return "On track";
  return [overdue ? `${overdue} overdue` : "", atRisk ? `${atRisk} at risk` : ""].filter(Boolean).join(", ");
}

/** The relay delivers within about a second (ADR-009): Activity reloads once, this long after the user's own change. */
export const ACTIVITY_RELOAD_MS = 2000;

export function TransactionPage() {
  const { id = "" } = useParams();
  const mayComplete = useSession((s) => s.permissions["milestone:complete"] !== undefined);
  const mayReadCommission = useSession((s) => s.permissions["commission:read"] !== undefined);
  const [view, setView] = useState<TransactionView>();
  const [loadError, setLoadError] = useState<Error>();
  const [actionError, setActionError] = useState<string>();
  const [notice, setNotice] = useState("");
  const [activityKey, setActivityKey] = useState(0);
  const reloadActivity = () => setActivityKey((key) => key + 1);
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);
  const reloadActivityLater = () => {
    clearTimeout(reloadTimer.current);
    reloadTimer.current = setTimeout(reloadActivity, ACTIVITY_RELOAD_MS);
  };
  const [closingKey, setClosingKey] = useState(0);
  const checkClosing = () => setClosingKey((key) => key + 1);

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
      <EmptyState title={notFound ? "Transaction not found" : "Could not load this transaction"}>
        <p>{notFound ? "It may have been removed, or the link is wrong." : loadError.message}</p>
        <ButtonLink to="/transactions">Back to transactions</ButtonLink>
      </EmptyState>
    );
  }
  if (!view) return <p className="text-muted">Loading transaction…</p>;

  const { transaction, flags, experiments } = view;
  const active = transaction.status === "active";
  const canComplete = mayComplete && active;
  const facts = [
    ["Office", transaction.office],
    ["Offer accepted", formatDate(transaction.acceptedDate)],
    ["Closing", formatDate(transaction.closingDate)],
    ["Progress", `${transaction.summary.done} of ${transaction.summary.total} done`],
    ["Attention", attention(transaction)],
  ];

  async function complete(milestoneId: string, evidence?: string) {
    setActionError(undefined);
    setNotice("");
    try {
      const updated = await api.completeMilestone(transaction.id, milestoneId, evidence);
      setView((v) => (v ? { ...v, transaction: updated } : v));
      const title = updated.milestones.find((m) => m.id === milestoneId)?.title ?? "Milestone";
      setNotice(`${title} marked done`);
      reloadActivityLater();
    } catch (err) {
      setActionError(errorMessage(err));
    }
    // After a refusal too: "Ready to close" must agree with what the user has just read.
    checkClosing();
  }

  return (
    <>
      <PageHeader
        back={{ to: "/transactions", label: "Transactions" }}
        title={
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold leading-tight">{transaction.propertyAddress}</h1>
            <Chip kind={transaction.status}>{TRANSACTION_STATUSES[transaction.status] ?? transaction.status}</Chip>
          </div>
        }
      />

      <Card className="mb-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="milestones-heading">
          <Card>
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 id="milestones-heading" className="text-lg font-semibold">
                Milestones
              </h2>
              <span className="text-sm text-muted">
                {plural(transaction.summary.total - transaction.summary.done, "open milestone")}
              </span>
            </div>
            <p role="status" className={notice ? `${noticeClass("success")} mb-4` : "sr-only"}>
              {notice}
            </p>
            {actionError && (
              <p role="alert" className={`${noticeClass("danger")} mb-4`}>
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
          </Card>
        </section>

        <section aria-labelledby="parties-heading">
          <Card>
            <h2 id="parties-heading" className="mb-3 text-lg font-semibold">
              Parties
            </h2>
            <ul className="divide-y divide-line">
              {transaction.parties.map((p, i) => (
                <li key={`${p.role}-${i}`} className="flex flex-col py-2.5 text-sm first:pt-0 last:pb-0">
                  <span className="text-xs font-medium uppercase tracking-wide text-muted">{PARTY_ROLES[p.role] ?? p.role}</span>
                  <span className="font-semibold">{p.name}</span>
                  {p.organization && <span className="text-muted">{p.organization}</span>}
                  {p.email && <a href={`mailto:${p.email}`}>{p.email}</a>}
                </li>
              ))}
            </ul>
          </Card>
        </section>
      </div>

      <div className="mt-5 space-y-5">
        {active && <ClosingSection transactionId={transaction.id} reloadKey={closingKey} />}
        <PartnerTasksSection
          transactionId={transaction.id}
          active={active}
          onChanged={() => {
            checkClosing();
            reloadActivityLater();
          }}
        />
        {transaction.status === "closed" && mayReadCommission && (
          <CommissionSection transactionId={transaction.id} hasOffer={transaction.offerId !== undefined} onChanged={reloadActivityLater} />
        )}
        <DocumentsSection
          transactionId={transaction.id}
          active={active}
          onChanged={() => {
            checkClosing();
            // compliance-node stores a document's audit event with the change itself: no relay to wait for.
            reloadActivity();
          }}
        />
        <ActivitySection transactionId={transaction.id} reloadKey={activityKey} />
      </div>
    </>
  );
}
