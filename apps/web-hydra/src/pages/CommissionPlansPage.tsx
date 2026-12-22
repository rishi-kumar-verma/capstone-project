import { api, errorMessage } from "../api";
import { AddPlanForm } from "../components/AddPlanForm";
import { Card, noticeClass, PageHeader } from "../components/ui";
import { formatDollars, formatPercent } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

/** The commission plans a finance clerk picks from when calculating. The managing broker adds more. */
export function CommissionPlansPage() {
  const mayAdd = useSession((s) => s.permissions["commission:plans"] !== undefined);
  const { data, error, loading, reload } = useLoad("plans", () => api.commissionPlans());
  return (
    <>
      <PageHeader title="Commission plans" description="How a commission splits between the agent and the brokerage." />
      {mayAdd && <AddPlanForm onAdded={reload} />}

      {error !== undefined && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the plans: ${errorMessage(error)}`}</p>
      )}
      {loading && !data && <p className="text-muted">Loading plans…</p>}

      {data && (
        <Card flush>
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <caption className="sr-only">Commission plans</caption>
              <thead className="border-b border-line bg-canvas">
                <tr>
                  {["Plan", "Agent split", "Brokerage fee", "Referral fee"].map((h) => (
                    <th key={h} scope="col" className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.items.map((plan) => (
                  <tr key={plan.id}>
                    <td className="px-4 py-3 font-semibold">{plan.name}</td>
                    <td className="px-4 py-3">{formatPercent(plan.agentSplitBps)}</td>
                    <td className="px-4 py-3">{formatDollars(plan.brokerageFee)}</td>
                    <td className="px-4 py-3">{formatPercent(plan.referralBps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
