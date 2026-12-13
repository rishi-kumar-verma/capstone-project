import { useEffect, useId, useState } from "react";
import { Bar, BarChart, Cell, LabelList, Tooltip, XAxis, YAxis } from "recharts";
import { api, errorMessage, type TransactionStats } from "../api";
import { HEALTH_COLORS, healthLabel } from "../components/HealthBadge";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { TRANSACTION_STATUSES } from "../format";
import { useSession } from "../store/session";

/** One series, one colour (brand-600 passes the dataviz chroma and 3:1 checks). */
const SERIES_COLOR = "#0d9488";
const INK = "#10302d";
const HOVER = "#e8f0f3";

interface Datum {
  key: string;
  label: string;
  count: number;
  color: string;
}

function HorizontalBars({ data, unit }: { data: Datum[]; unit: string }) {
  return (
    <BarChart
      responsive
      layout="vertical"
      data={data}
      margin={{ top: 4, right: 40, bottom: 4, left: 8 }}
      style={{ width: "100%", height: data.length * 44 + 16 }}
    >
      <XAxis type="number" hide allowDecimals={false} />
      <YAxis
        type="category"
        dataKey="label"
        width={88}
        tickLine={false}
        axisLine={{ stroke: "#d3e2df" }}
        tick={{ fill: INK, fontSize: 13 }}
      />
      <Tooltip
        cursor={{ fill: HOVER }}
        formatter={(value) => [value, unit]}
        contentStyle={{ borderRadius: 6, borderColor: "#d3e2df", color: INK, fontSize: 13 }}
        labelStyle={{ color: INK, fontWeight: 600 }}
      />
      {/* <= 24 px bars, rounded at the data end and square at the baseline, value at the tip. */}
      {/* minPointSize: Recharts drops zero-length bars and their labels; a 2px stub keeps the "0" label. */}
      <Bar dataKey="count" name={unit} barSize={20} minPointSize={2} radius={[0, 4, 4, 0]} isAnimationActive={false}>
        {data.map((d) => (
          <Cell key={d.key} fill={d.color} />
        ))}
        <LabelList dataKey="count" position="right" fill={INK} fontSize={13} fontWeight={600} />
      </Bar>
    </BarChart>
  );
}

function ChartCard({ title, unit, data }: { title: string; unit: string; data: Datum[] }) {
  const id = useId();
  const [showTable, setShowTable] = useState(false);
  return (
    <Card>
      <figure aria-labelledby={`${id}-title`} className="m-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <figcaption id={`${id}-title`} className="text-lg font-semibold">
            {title}
          </figcaption>
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={showTable}
            aria-controls={`${id}-table`}
            aria-label={`${showTable ? "Hide" : "Show"} data table for ${title}`}
            onClick={() => setShowTable((v) => !v)}
          >
            {showTable ? "Hide data table" : "Show data table"}
          </Button>
        </div>
        <HorizontalBars data={data} unit={unit} />
        {showTable && (
          <table id={`${id}-table`} className="mt-3 w-full max-w-xs text-sm">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="py-1.5 text-left font-semibold text-muted">
                  {unit === "Transactions" ? "Status" : "Health"}
                </th>
                <th scope="col" className="py-1.5 text-right font-semibold text-muted">
                  {unit}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.map((d) => (
                <tr key={d.key}>
                  <th scope="row" className="py-1.5 text-left font-normal">
                    {d.label}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </figure>
    </Card>
  );
}

function StatTile({ label, value, tone = "ink" }: { label: string; value: number; tone?: "ink" | "warning" | "danger" }) {
  const color = { ink: "text-ink", warning: "text-warning-800", danger: "text-danger-700" }[tone];
  return (
    <li className="rounded-lg border border-line bg-white px-4 py-3 shadow-sm">
      <span className="block text-sm text-muted">{label}</span>
      <span className={`block text-2xl font-semibold tabular-nums ${color}`}>{value.toLocaleString("en-US")}</span>
    </li>
  );
}

export function DashboardPage() {
  const ownScope = useSession((s) => s.permissions["transaction:read"] === "own");
  const canCreate = useSession((s) => s.permissions["transaction:create"] !== undefined);
  const [stats, setStats] = useState<TransactionStats>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    api
      .stats()
      .then((s) => !cancelled && setStats(s))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  const header = (
    <PageHeader
      title="Dashboard"
      description={ownScope ? "Transactions where you are the buyer's or listing agent." : "Across all transactions."}
    />
  );

  if (error) {
    return (
      <>
        {header}
        <p role="alert" className={noticeClass("danger")}>
          {error}
        </p>
      </>
    );
  }
  if (!stats) {
    return (
      <>
        {header}
        <p className="text-muted">Loading dashboard…</p>
      </>
    );
  }

  const { byStatus, milestonesByHealth: byHealth } = stats;
  const total = byStatus.active + byStatus.closed + byStatus.cancelled;
  if (total === 0) {
    return (
      <>
        {header}
        <EmptyState title="No transactions yet">
          <p>Charts appear once the first accepted offer is opened as a transaction.</p>
          {canCreate && (
            <ButtonLink to="/transactions/new" variant="primary">
              New transaction
            </ButtonLink>
          )}
        </EmptyState>
      </>
    );
  }

  const statusData: Datum[] = (["active", "closed", "cancelled"] as const).map((key) => ({
    key,
    label: TRANSACTION_STATUSES[key] ?? key,
    count: byStatus[key],
    color: SERIES_COLOR,
  }));
  const healthData: Datum[] = (["on_track", "at_risk", "overdue", "complete"] as const).map((key) => ({
    key,
    label: healthLabel(key),
    count: byHealth[key],
    color: HEALTH_COLORS[key],
  }));

  return (
    <>
      {header}
      <ul aria-label="Headline numbers" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Active transactions" value={byStatus.active} />
        <StatTile label="Closed" value={byStatus.closed} />
        <StatTile label="Milestones at risk" value={byHealth.at_risk} tone={byHealth.at_risk > 0 ? "warning" : "ink"} />
        <StatTile label="Overdue milestones" value={byHealth.overdue} tone={byHealth.overdue > 0 ? "danger" : "ink"} />
      </ul>
      <div className="grid gap-5 lg:grid-cols-2">
        <ChartCard title="Transactions by status" unit="Transactions" data={statusData} />
        <ChartCard title="Milestones by health" unit="Milestones" data={healthData} />
      </div>
      <p className="mt-3 text-xs text-muted">
        Milestone health counts active transactions only.
      </p>
    </>
  );
}
