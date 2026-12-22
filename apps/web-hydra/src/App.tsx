import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { setUnauthorizedHandler, type Permission } from "./api";
import { Layout } from "./components/Layout";
import { ButtonLink, EmptyState } from "./components/ui";
import { AgentPage } from "./pages/AgentPage";
import { AgentsPage } from "./pages/AgentsPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { ComplianceReviewsPage } from "./pages/ComplianceReviewsPage";
import { ListingPage } from "./pages/ListingPage";
import { ListingsPage } from "./pages/ListingsPage";
import { LoginPage } from "./pages/LoginPage";
import { NewTransactionPage } from "./pages/NewTransactionPage";
import { OnboardAgentPage } from "./pages/OnboardAgentPage";
import { OpenTransactionPage } from "./pages/OpenTransactionPage";
import { CommissionPlansPage } from "./pages/CommissionPlansPage";
import { CommissionsPage } from "./pages/CommissionsPage";
import { PartnerTasksPage } from "./pages/PartnerTasksPage";
import { RegisterPropertyPage } from "./pages/RegisterPropertyPage";
import { SystemPage } from "./pages/SystemPage";
import { TransactionPage } from "./pages/TransactionPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { useSession } from "./store/session";

// The charts library is large; only people who open the dashboard download it.
const DashboardPage = lazy(() => import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage })));

/** Loads the session once, and forgets it whenever the BFF answers 401. */
export function SessionLoader() {
  useEffect(() => {
    void useSession.getState().load();
    setUnauthorizedHandler(() => useSession.getState().reset());
    return () => setUnauthorizedHandler(undefined);
  }, []);
  return null;
}

function RequireAuth({ children }: { children: ReactNode }) {
  const status = useSession((s) => s.status);
  const location = useLocation();
  if (status === "loading") return <p className="p-6 text-muted">Loading…</p>;
  if (status === "anonymous") {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <>{children}</>;
}

function RequirePermission({ permission, message, children }: { permission: Permission; message: string; children: ReactNode }) {
  const allowed = useSession((s) => s.permissions[permission] !== undefined);
  if (allowed) return <>{children}</>;
  return (
    <EmptyState title="Not available">
      <p>{message}</p>
      <ButtonLink to="/transactions">Back to transactions</ButtonLink>
    </EmptyState>
  );
}

function SystemRoute() {
  const allowed = useSession((s) => s.permissions["system:health"] !== undefined && s.flags.systemStatusPage === true);
  return allowed ? <SystemPage /> : <Navigate to="/transactions" replace />;
}

function NotFound() {
  return (
    <EmptyState title="Page not found">
      <ButtonLink to="/transactions">Go to transactions</ButtonLink>
    </EmptyState>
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
        <Route
          path="/dashboard"
          element={
            <Suspense fallback={<p className="text-muted">Loading dashboard…</p>}>
              <DashboardPage />
            </Suspense>
          }
        />
        <Route
          path="/transactions/new"
          element={
            <RequirePermission permission="transaction:create" message="Your role can't open new transactions.">
              <NewTransactionPage />
            </RequirePermission>
          }
        />
        <Route path="/transactions/:id" element={<TransactionPage />} />
        <Route
          path="/agents"
          element={
            <RequirePermission permission="agent:read" message="Your role can't see agents.">
              <AgentsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/agents/new"
          element={
            <RequirePermission permission="agent:onboard" message="Your role can't onboard agents.">
              <OnboardAgentPage />
            </RequirePermission>
          }
        />
        <Route
          path="/agents/:id"
          element={
            <RequirePermission permission="agent:read" message="Your role can't see agents.">
              <AgentPage />
            </RequirePermission>
          }
        />
        <Route
          path="/listings"
          element={
            <RequirePermission permission="listing:read" message="Your role can't see listings.">
              <ListingsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/listings/new"
          element={
            <RequirePermission permission="listing:write" message="Your role can't register properties.">
              <RegisterPropertyPage />
            </RequirePermission>
          }
        />
        <Route
          path="/listings/:id"
          element={
            <RequirePermission permission="listing:read" message="Your role can't see listings.">
              <ListingPage />
            </RequirePermission>
          }
        />
        <Route
          path="/offers/:id/open"
          element={
            <RequirePermission permission="transaction:create" message="Your role can't open new transactions.">
              <OpenTransactionPage />
            </RequirePermission>
          }
        />
        <Route
          path="/compliance"
          element={
            <RequirePermission permission="compliance:review" message="Your role can't review compliance files.">
              <ComplianceReviewsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/partner-tasks"
          element={
            <RequirePermission permission="partner:read" message="Your role can't see partner tasks.">
              <PartnerTasksPage />
            </RequirePermission>
          }
        />
        <Route
          path="/commissions"
          element={
            <RequirePermission permission="commission:read" message="Your role can't see commissions.">
              <CommissionsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/commission-plans"
          element={
            <RequirePermission permission="commission:read" message="Your role can't see commission plans.">
              <CommissionPlansPage />
            </RequirePermission>
          }
        />
        <Route
          path="/audit"
          element={
            <RequirePermission permission="audit:read" message="Your role can't open the audit log.">
              <AuditLogPage />
            </RequirePermission>
          }
        />
        <Route path="/system" element={<SystemRoute />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <SessionLoader />
      <AppRoutes />
    </BrowserRouter>
  );
}
