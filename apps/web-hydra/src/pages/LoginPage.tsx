import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { errorMessage } from "../api";
import { Logo } from "../components/Logo";
import { Button, inputClass, labelClass, noticeClass } from "../components/ui";
import { useSession } from "../store/session";

export function LoginPage() {
  const status = useSession((s) => s.status);
  const login = useSession((s) => s.login);
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/transactions";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (status === "signed-in") return <Navigate to={from} replace />;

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
    <main id="main" className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <Logo size={36} />
          <div>
            <h1 className="text-xl font-bold">BrokerFlow Nexus</h1>
            <p className="text-sm text-muted">Transaction coordination for brokerages</p>
          </div>
        </div>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {error && (
            <p role="alert" className={noticeClass("danger")}>
              {error}
            </p>
          )}
          <div>
            <label htmlFor="username" className={labelClass}>
              Username
            </label>
            <input
              id="username"
              className={inputClass()}
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div>
            <label htmlFor="password" className={labelClass}>
              Password
            </label>
            <input
              id="password"
              type="password"
              className={inputClass()}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <Button type="submit" variant="primary" className="w-full" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>
        <p className="mt-6 border-t border-line pt-4 text-xs leading-relaxed text-muted">
          Demo accounts: <code>coordinator</code>, <code>agent</code>, <code>compliance</code>, <code>finance</code>,{" "}
          <code>office</code>, <code>broker</code>, <code>admin</code>. They share the password set as{" "}
          <code>DEMO_USER_PASSWORD</code> in your <code>.env</code>.
        </p>
      </div>
    </main>
  );
}
