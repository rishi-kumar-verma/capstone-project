import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type SystemHealth } from "../api";
import { Button, Card, Chip, noticeClass, PageHeader } from "../components/ui";

const STATE_LABELS: Record<string, string> = { ok: "OK", degraded: "Degraded", down: "Down" };

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";
const td = "px-4 py-3 align-top";

export function SystemPage() {
  const [data, setData] = useState<SystemHealth>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      setData(await api.systemHealth());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const healthy = data?.services.filter((s) => s.state === "ok").length ?? 0;

  return (
    <>
      <PageHeader
        title="System status"
        description={
          data ? `${healthy} of ${data.services.length} services healthy` : "Health of the gateway and the domain services."
        }
        actions={
          <Button onClick={() => void load()} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />

      {error && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>
          {error}
        </p>
      )}

      {data && (
        <Card flush>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Service health</caption>
              <thead className="border-b border-line bg-canvas">
                <tr>
                  <th scope="col" className={th}>
                    Service
                  </th>
                  <th scope="col" className={th}>
                    State
                  </th>
                  <th scope="col" className={`${th} hidden sm:table-cell`}>
                    Version
                  </th>
                  <th scope="col" className={th}>
                    Checks
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                <tr>
                  <td className={`${td} font-semibold`}>gateway</td>
                  <td className={td}>
                    <Chip kind={data.gateway.state}>{STATE_LABELS[data.gateway.state] ?? data.gateway.state}</Chip>
                  </td>
                  <td className={`${td} hidden sm:table-cell`}>{data.gateway.version}</td>
                  <td className={`${td} text-muted`}>—</td>
                </tr>
                {data.services.map((s) => (
                  <tr key={s.name}>
                    <td className={`${td} font-semibold`}>{s.name}</td>
                    <td className={td}>
                      <Chip kind={s.state}>{STATE_LABELS[s.state] ?? s.state}</Chip>
                    </td>
                    <td className={`${td} hidden sm:table-cell`}>{s.version ?? "—"}</td>
                    <td className={td}>
                      <ul className="space-y-0.5">
                        {Object.entries(s.checks ?? {}).map(([k, v]) => (
                          <li key={k}>{`${k}: ${v}`}</li>
                        ))}
                      </ul>
                    </td>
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
