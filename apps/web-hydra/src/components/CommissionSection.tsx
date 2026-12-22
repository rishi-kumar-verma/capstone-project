import { useRef, useState } from "react";
import { api, type Commission } from "../api";
import { formatDate, formatDollarsAndCents, PAYEE_TYPES, personName } from "../format";
import { useSession } from "../store/session";
import { useChanges } from "../useChanges";
import { useLoad } from "../useLoad";
import { CalculateCommissionForm } from "./CalculateCommissionForm";
import { CommissionBreakdown } from "./CommissionBreakdown";
import { ReasonForm } from "./ReasonForm";
import { StatusChip } from "./StatusChip";
import { Button, Card, noticeClass } from "./ui";

const HEADING = "commission-heading";
/** The words of commission-node's refusal (domain/lifecycle.ts). */
const NO_OFFER = "This transaction wasn't opened from an offer, so it has no sale price.";

interface CommissionSectionProps {
  transactionId: string;
  /** Whether the transaction was opened from an offer: without one it has no sale price to work from. */
  hasOffer: boolean;
  /** Called after each change. Its audit event arrives a little later. */
  onChanged: () => void;
}

/** What the closed deal pays, who gets it, and how far it is (ADR-014). It loads on its own. */
export function CommissionSection({ transactionId, hasOffer, onChanged }: CommissionSectionProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const mayPrepare = useSession((s) => s.permissions["commission:prepare"] !== undefined);
  const mayApprove = useSession((s) => s.permissions["commission:approve"] !== undefined);
  const { data, error, loading, reload, replace } = useLoad(transactionId, () => api.commission(transactionId));
  const { running, notice, problem, change } = useChanges<Commission>({
    headingId: HEADING,
    show: (commission) => replace({ commission }),
    refresh: async () => replace(await api.commission(transactionId)),
    onChanged,
  });
  const [calculating, setCalculating] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const busy = running !== undefined;
  const commission = data?.commission;

  const act = (item: string, done: string, run: () => Promise<Commission>) => change({ item, done, run });

  return (
    <section id="commission" aria-labelledby={HEADING} className="scroll-mt-18 lg:scroll-mt-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 ref={heading} id={HEADING} tabIndex={-1} className="text-lg font-semibold">
            Commission
          </h2>
          {commission && <StatusChip status={commission.status} />}
        </div>

        <p aria-live="polite" className={notice ? `${noticeClass("success")} mb-4` : "sr-only"}>
          {notice}
        </p>
        {problem && (
          <p role="alert" className={`${noticeClass("danger")} mb-4`}>
            {problem.message}
          </p>
        )}
        {error !== undefined && (
          <div role="alert" className={`${noticeClass("danger")} flex flex-wrap items-center justify-between gap-3`}>
            <span>The commission isn't available right now.</span>
            <Button
              size="sm"
              onClick={() => {
                heading.current?.focus();
                reload();
              }}
            >
              Retry
            </Button>
          </div>
        )}
        {!data && loading && <p className="text-sm text-muted">Loading the commission…</p>}

        {data && !commission && (
          <>
            {hasOffer ? (
              <p className="mb-3 text-sm text-muted">No commission yet.</p>
            ) : (
              <p className="text-sm text-muted">{NO_OFFER}</p>
            )}
            {hasOffer && mayPrepare && <CalculateCommissionForm transactionId={transactionId} busy={busy} onChange={change} onCalculated={() => undefined} />}
          </>
        )}

        {commission && (
          <div className="space-y-4">
            <p className="text-sm">
              Plan: <span className="font-semibold">{commission.planName}</span>
            </p>
            <CommissionBreakdown breakdown={commission.breakdown} />
            <p className="text-sm text-muted">
              {`Prepared by ${personName(commission.preparedBy)} on ${formatDate(commission.preparedAt)}`}
              {commission.decidedBy && commission.decidedAt && (
                <>
                  <br />
                  {`Decided by ${personName(commission.decidedBy)} on ${formatDate(commission.decidedAt)}`}
                </>
              )}
            </p>
            {commission.status === "rejected" && commission.rejectionReason && (
              <p className={noticeClass("warning")}>{`Rejected: ${commission.rejectionReason}`}</p>
            )}

            {commission.payouts.length > 0 && (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[30rem] text-sm">
                  <caption className="sr-only">Payouts</caption>
                  <thead className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide text-muted">
                    <tr>
                      <th scope="col" className="py-2 pr-4">
                        Payee type
                      </th>
                      <th scope="col" className="py-2 pr-4">
                        Payee
                      </th>
                      <th scope="col" className="py-2 pr-4 text-right">
                        Amount
                      </th>
                      <th scope="col" className="py-2 pr-4">
                        Status
                      </th>
                      <th scope="col" className="py-2">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {commission.payouts.map((payout) => (
                      <tr key={payout.id}>
                        <td className="py-2 pr-4">{PAYEE_TYPES[payout.payeeType] ?? payout.payeeType}</td>
                        <td className="py-2 pr-4">{payout.payee}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{formatDollarsAndCents(payout.amount)}</td>
                        <td className="py-2 pr-4">
                          <StatusChip status={payout.status} />
                        </td>
                        <td className="py-2">
                          {mayPrepare && payout.status === "generated" && (
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => void act(`payout-${payout.id}`, `${payout.payee} marked paid`, () => api.markPayoutPaid(transactionId, payout.id))}
                            >
                              Mark paid
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {mayPrepare && commission.status === "draft" && (
                <>
                  <Button size="sm" disabled={busy || calculating} onClick={() => setCalculating(true)}>
                    Recalculate
                  </Button>
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void act("submit", "Submitted for approval", () => api.submitCommission(transactionId))}>
                    Submit for approval
                  </Button>
                </>
              )}
              {mayApprove && commission.status === "submitted" && (
                <>
                  <Button size="sm" variant="primary" disabled={busy} onClick={() => void act("approve", "Commission approved", () => api.approveCommission(transactionId))}>
                    Approve
                  </Button>
                  <Button size="sm" disabled={busy || rejecting} onClick={() => setRejecting(true)}>
                    Reject
                  </Button>
                </>
              )}
              {mayPrepare && commission.status === "rejected" && (
                <Button size="sm" variant="primary" disabled={busy || calculating} onClick={() => setCalculating(true)}>
                  Calculate
                </Button>
              )}
              {mayPrepare && commission.status === "approved" && (
                <Button size="sm" variant="primary" disabled={busy} onClick={() => void act("payouts", "Payouts generated", () => api.generatePayouts(transactionId))}>
                  Generate payouts
                </Button>
              )}
            </div>

            {rejecting && mayApprove && commission.status === "submitted" && (
              <ReasonForm
                label="Reason"
                required
                submitLabel="Reject commission"
                pending={busy}
                onCancel={() => setRejecting(false)}
                onSubmit={(reason) => {
                  setRejecting(false);
                  void act("reject", "Commission rejected", () => api.rejectCommission(transactionId, reason));
                }}
              />
            )}
            {calculating && mayPrepare && (commission.status === "draft" || commission.status === "rejected") && (
              <CalculateCommissionForm
                transactionId={transactionId}
                busy={busy}
                onChange={change}
                onCalculated={() => setCalculating(false)}
                onCancel={() => setCalculating(false)}
              />
            )}
          </div>
        )}
      </Card>
    </section>
  );
}
