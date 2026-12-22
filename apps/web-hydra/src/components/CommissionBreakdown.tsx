import type { Commission } from "../api";
import { formatDollarsAndCents, formatPercent } from "../format";

/** How a commission splits: the sale, the commission, then who gets what. Money has cents. */
export function CommissionBreakdown({ breakdown: b }: { breakdown: Commission["breakdown"] }) {
  const rows: [string, string, boolean?][] = [
    ["Sale price", formatDollarsAndCents(b.salePrice)],
    [`Commission rate`, formatPercent(b.rateBps)],
    ["Gross commission", formatDollarsAndCents(b.gross), true],
    ...(b.referral > 0 || b.referralPayee
      ? ([[`Referral fee (${formatPercent(b.referralBps)})${b.referralPayee ? ` to ${b.referralPayee}` : ""}`, formatDollarsAndCents(b.referral)]] as [string, string][])
      : []),
    [`Agent share (${formatPercent(b.agentSplitBps)})`, formatDollarsAndCents(b.agentShare)],
    ["Brokerage share", formatDollarsAndCents(b.brokerageShare)],
    ["Brokerage fee", formatDollarsAndCents(b.brokerageFee)],
    ["Agent net", formatDollarsAndCents(b.agentNet), true],
    ["Brokerage total", formatDollarsAndCents(b.brokerageTotal), true],
  ];
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[18rem] text-sm">
        <caption className="sr-only">Commission breakdown</caption>
        <tbody className="divide-y divide-line">
          {rows.map(([label, value, strong]) => (
            <tr key={label}>
              <th scope="row" className="py-2 pr-4 text-left font-normal text-muted">
                {label}
              </th>
              <td className={`py-2 text-right tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
