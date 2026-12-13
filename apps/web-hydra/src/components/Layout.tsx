import { NavLink, Outlet } from "react-router";
import { roleLabel } from "../format";
import { useSession } from "../session";
import { Logo } from "./Logo";

export function Layout() {
  const { user, flags, logout } = useSession();
  const isCoordinator = user?.role === "coordinator";
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <header className="topbar">
        <div className="topbar__inner">
          <NavLink to="/transactions" className="brand">
            <Logo size={24} />
            <span>BrokerFlow Nexus</span>
          </NavLink>
          <nav aria-label="Main" className="nav">
            <NavLink to="/transactions" end>
              Transactions
            </NavLink>
            {isCoordinator && <NavLink to="/transactions/new">New transaction</NavLink>}
            {flags.systemStatusPage && <NavLink to="/system">System</NavLink>}
          </nav>
          {user && (
            <div className="user">
              <span className="user__text">
                <span className="user__name">{user.name}</span>
                <span className="user__role">{roleLabel(user.role)}</span>
              </span>
              <button type="button" className="btn btn--ghost btn--small" onClick={() => void logout()}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>
      <main id="main" className="page" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}
