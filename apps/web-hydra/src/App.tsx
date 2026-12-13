import type { ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router";
import { Layout } from "./components/Layout";
import { TransactionPage } from "./pages/TransactionPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { LoginPage } from "./pages/LoginPage";
import { NewTransactionPage } from "./pages/NewTransactionPage";
import { SystemPage } from "./pages/SystemPage";
import { SessionProvider, useSession } from "./session";

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) return <p className="page-loading">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  return <>{children}</>;
}

function NewTransactionRoute() {
  const { user } = useSession();
  if (user?.role === "coordinator") return <NewTransactionPage />;
  return (
    <div className="empty">
      <h1>New transaction</h1>
      <p className="muted">Only transaction coordinators can open new transactions.</p>
      <Link to="/transactions" className="btn btn--secondary">
        Back to transactions
      </Link>
    </div>
  );
}

function SystemRoute() {
  const { flags } = useSession();
  return flags.systemStatusPage ? <SystemPage /> : <Navigate to="/transactions" replace />;
}

function NotFound() {
  return (
    <div className="empty">
      <h1>Page not found</h1>
      <Link to="/transactions" className="btn btn--secondary">
        Go to transactions
      </Link>
    </div>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/transactions" replace />} />
        <Route path="/transactions" element={<TransactionsPage />} />
        <Route path="/transactions/new" element={<NewTransactionRoute />} />
        <Route path="/transactions/:id" element={<TransactionPage />} />
        <Route path="/system" element={<SystemRoute />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <AppRoutes />
      </SessionProvider>
    </BrowserRouter>
  );
}
