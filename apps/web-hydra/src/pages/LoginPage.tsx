import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { errorMessage } from "../api";
import { Logo } from "../components/Logo";
import { useSession } from "../session";

export function LoginPage() {
  const { user, login } = useSession();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/transactions";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={from} replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <main className="login" id="main">
      <div className="login__card">
        <div className="login__brand">
          <Logo size={36} />
          <div>
            <h1>BrokerFlow Nexus</h1>
            <p className="muted">Transaction coordination for brokerages</p>
          </div>
        </div>
        <form onSubmit={onSubmit} className="stack" noValidate>
          {error && (
            <p role="alert" className="notice notice--error">
              {error}
            </p>
          )}
          <div className="field">
            <label htmlFor="username">Username</label>
            <input
              id="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="login__hint">
          Demo accounts: <code>coordinator</code>, <code>compliance</code>, <code>finance</code>, <code>office</code>.
          The password is <code>DEMO_USER_PASSWORD</code> in <code>deploy/podman/.env</code>.
        </p>
      </div>
    </main>
  );
}
