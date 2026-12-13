import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type SystemHealth } from "../api";

const STATE_LABELS: Record<string, string> = { ok: "OK", degraded: "Degraded", down: "Down" };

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
      <div className="page__header">
        <div>
          <h1>System status</h1>
          <p className="muted">
            {data
              ? `${healthy} of ${data.services.length} services healthy`
              : "Health of the gateway and the five domain services."}
          </p>
        </div>
        <button type="button" className="btn btn--secondary" onClick={() => void load()} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && (
        <p role="alert" className="notice notice--error">
          {error}
        </p>
      )}

      {data && (
        <div className="card card--flush">
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">Service health</caption>
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">State</th>
                  <th scope="col" className="col-optional">
                    Version
                  </th>
                  <th scope="col">Checks</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="table__primary">gateway</td>
                  <td>
                    <span className={`chip chip--${data.gateway.state}`}>
                      {STATE_LABELS[data.gateway.state] ?? data.gateway.state}
                    </span>
                  </td>
                  <td className="col-optional">{data.gateway.version}</td>
                  <td className="muted">—</td>
                </tr>
                {data.services.map((s) => (
                  <tr key={s.name}>
                    <td className="table__primary">{s.name}</td>
                    <td>
                      <span className={`chip chip--${s.state}`}>{STATE_LABELS[s.state] ?? s.state}</span>
                    </td>
                    <td className="col-optional">{s.version ?? "—"}</td>
                    <td>
                      <ul className="checks">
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
        </div>
      )}
    </>
  );
}
