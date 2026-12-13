import { NavLink, Outlet } from "react-router";
import { roleLabel } from "../format";
import { useSession } from "../store/session";
import { Logo } from "./Logo";
import { Button } from "./ui";

const navLink = ({ isActive }: { isActive: boolean }) =>
  "inline-flex min-h-10 items-center rounded-md px-3 text-sm font-medium no-underline hover:no-underline pointer-coarse:min-h-11 " +
  (isActive ? "bg-brand-50 text-brand-800" : "text-ink hover:bg-subtle");

/** Navigation follows the user's permissions, never role names. */
export function Layout() {
  const { user, flags, can, logout } = useSession();
  const links = [
    { to: "/transactions", label: "Transactions", show: can("transaction:read"), end: true },
    { to: "/dashboard", label: "Dashboard", show: can("transaction:read") },
    { to: "/transactions/new", label: "New transaction", show: can("transaction:create") },
    { to: "/system", label: "System", show: can("system:health") && flags.systemStatusPage === true },
  ].filter((link) => link.show);

  return (
    <>
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-brand-700 px-4 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 sm:px-6">
          <NavLink
            to="/transactions"
            className="flex items-center gap-2 font-bold text-brand-800 no-underline hover:no-underline"
          >
            <Logo size={24} />
            <span>BrokerFlow Nexus</span>
          </NavLink>
          <nav aria-label="Main" className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto">
            {links.map((link) => (
              <NavLink key={link.to} to={link.to} end={link.end} className={navLink}>
                {link.label}
              </NavLink>
            ))}
          </nav>
          {user && (
            <div className="ml-auto flex items-center gap-3">
              <span className="hidden text-right leading-tight sm:block">
                <span className="block text-sm font-semibold">{user.name}</span>
                <span className="block text-xs text-muted">{roleLabel(user.role)}</span>
              </span>
              <Button variant="ghost" size="sm" onClick={() => void logout().catch(() => undefined)}>
                Sign out
              </Button>
            </div>
          )}
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-7xl px-4 py-6 focus:outline-none sm:px-6">
        <Outlet />
      </main>
    </>
  );
}
