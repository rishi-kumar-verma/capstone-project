import type { ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router";
import { Layout } from "./components/Layout";
import { DealPage } from "./pages/DealPage";
import { DealsPage } from "./pages/DealsPage";
import { LoginPage } from "./pages/LoginPage";
import { NewDealPage } from "./pages/NewDealPage";
import { SystemPage } from "./pages/SystemPage";
import { SessionProvider, useSession } from "./session";

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const location = useLocation();
  if (loading) return <p className="page-loading">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  return <>{children}</>;
}

function NewDealRoute() {
  const { user } = useSession();
  if (user?.role === "coordinator") return <NewDealPage />;
  return (
    <div className="empty">
      <h1>New deal</h1>
      <p className="muted">Only transaction coordinators can open new deals.</p>
      <Link to="/deals" className="btn btn--secondary">
        Back to deals
      </Link>
    </div>
  );
}

function SystemRoute() {
  const { flags } = useSession();
  return flags.systemStatusPage ? <SystemPage /> : <Navigate to="/deals" replace />;
}

function NotFound() {
  return (
    <div className="empty">
      <h1>Page not found</h1>
      <Link to="/deals" className="btn btn--secondary">
        Go to deals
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
        <Route index element={<Navigate to="/deals" replace />} />
        <Route path="/deals" element={<DealsPage />} />
        <Route path="/deals/new" element={<NewDealRoute />} />
        <Route path="/deals/:id" element={<DealPage />} />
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
