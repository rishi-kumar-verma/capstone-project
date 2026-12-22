import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet } from "react-router";
import { roleLabel } from "../format";
import { useSession } from "../store/session";
import {
  AuditIcon,
  ChartIcon,
  CloseIcon,
  CoinsIcon,
  CollapseIcon,
  ExpandIcon,
  HomeIcon,
  ListIcon,
  MenuIcon,
  PartnerIcon,
  PlanIcon,
  PlusIcon,
  PulseIcon,
  ReviewIcon,
  SignOutIcon,
  UserIcon,
} from "./icons";
import { Logo } from "./Logo";

const COLLAPSED_KEY = "brokerflow.nav.collapsed";

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

function storeCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, String(collapsed));
  } catch {
    // Storage disabled (some private modes): the choice lasts until the page reloads.
  }
}

const rowBase =
  "flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-sm font-medium no-underline hover:no-underline pointer-coarse:min-h-11";
const iconButton =
  "inline-flex size-10 items-center justify-center rounded-md text-ink hover:bg-subtle pointer-coarse:size-11";

/**
 * The app shell: a left sidebar with the main navigation and the signed-in user.
 * From the lg breakpoint it is always shown and collapses to an icon rail (the choice is remembered);
 * below it, it opens as a menu from the top bar.
 * Navigation follows the user's permissions, never role names.
 */
export function Layout() {
  const { user, flags, can, logout } = useSession();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);

  const links = [
    { to: "/transactions", label: "Transactions", icon: <ListIcon />, show: can("transaction:read"), end: true },
    { to: "/dashboard", label: "Dashboard", icon: <ChartIcon />, show: can("transaction:read") },
    { to: "/compliance", label: "Compliance reviews", icon: <ReviewIcon />, show: can("compliance:review") },
    { to: "/partner-tasks", label: "Partner tasks", icon: <PartnerIcon />, show: can("partner:read") },
    { to: "/commissions", label: "Commissions", icon: <CoinsIcon />, show: can("commission:read") },
    { to: "/commission-plans", label: "Commission plans", icon: <PlanIcon />, show: can("commission:read") },
    { to: "/agents", label: "Agents", icon: <UserIcon />, show: can("agent:read") },
    { to: "/listings", label: "Listings", icon: <HomeIcon />, show: can("listing:read") },
    { to: "/transactions/new", label: "New transaction", icon: <PlusIcon />, show: can("transaction:create") },
    { to: "/audit", label: "Audit log", icon: <AuditIcon />, show: can("audit:read") },
    {
      to: "/system",
      label: "System",
      icon: <PulseIcon />,
      show: can("system:health") && flags.systemStatusPage === true,
    },
  ].filter((link) => link.show);

  // While the menu is open on a small screen: focus its first link, and close it with Escape.
  useEffect(() => {
    if (!menuOpen) return;
    firstLink.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const closeMenu = () => setMenuOpen(false);
  const toggleCollapsed = () => {
    setCollapsed(!collapsed);
    storeCollapsed(!collapsed);
  };
  // Collapsing applies from lg up; the small-screen menu always shows labels.
  const label = collapsed ? "lg:sr-only" : "";
  const row = rowBase + (collapsed ? " lg:justify-center lg:px-0" : "");
  const navLink = ({ isActive }: { isActive: boolean }) =>
    `${row} ${isActive ? "bg-brand-50 text-brand-800" : "text-ink hover:bg-subtle"}`;

  return (
    <div className="min-h-screen lg:flex">
      <a
        href="#main"
        className="sr-only z-[60] rounded-md bg-brand-700 px-4 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to main content
      </a>

      {menuOpen && (
        <div
          data-testid="sidebar-backdrop"
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-ink/40 lg:hidden"
          onClick={closeMenu}
        />
      )}

      <div
        id="app-sidebar"
        data-collapsed={collapsed}
        data-open={menuOpen}
        className={
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-white transition-[transform,width] duration-200 " +
          "lg:visible lg:sticky lg:top-0 lg:z-auto lg:h-screen lg:shrink-0 lg:translate-x-0 " +
          (collapsed ? "lg:w-16 " : "lg:w-60 ") +
          (menuOpen ? "translate-x-0 shadow-xl" : "invisible -translate-x-full")
        }
      >
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3">
          <NavLink
            to="/transactions"
            onClick={closeMenu}
            className={
              "flex min-w-0 items-center gap-2 rounded-md font-bold text-brand-800 no-underline hover:no-underline " +
              (collapsed ? "lg:mx-auto" : "")
            }
          >
            <Logo size={28} />
            <span className={`truncate ${label}`}>BrokerFlow Nexus</span>
          </NavLink>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={closeMenu}
            className={`${iconButton} ml-auto lg:hidden`}
          >
            <CloseIcon />
          </button>
        </div>

        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
          <ul className="flex flex-col gap-1">
            {links.map((link, index) => (
              <li key={link.to}>
                <NavLink
                  ref={index === 0 ? firstLink : undefined}
                  to={link.to}
                  end={link.end}
                  title={collapsed ? link.label : undefined}
                  onClick={closeMenu}
                  className={navLink}
                >
                  {link.icon}
                  <span className={label}>{link.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="shrink-0 space-y-1 border-t border-line p-2">
          {user && (
            <>
              <div className={`px-3 py-1.5 leading-tight ${label}`}>
                <span className="block truncate text-sm font-semibold">{user.name}</span>
                <span className="block truncate text-xs text-muted">{roleLabel(user.role)}</span>
              </div>
              <button
                type="button"
                title={collapsed ? "Sign out" : undefined}
                onClick={() => void logout().catch(() => undefined)}
                className={`${row} text-ink hover:bg-subtle`}
              >
                <SignOutIcon />
                <span className={label}>Sign out</span>
              </button>
            </>
          )}
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls="app-sidebar"
            title={collapsed ? "Expand navigation" : undefined}
            onClick={toggleCollapsed}
            className={`${row} hidden text-muted hover:bg-subtle lg:flex`}
          >
            {collapsed ? <ExpandIcon /> : <CollapseIcon />}
            <span className={label}>{collapsed ? "Expand navigation" : "Collapse navigation"}</span>
          </button>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-white/95 px-2 backdrop-blur sm:px-4 lg:hidden">
          <button
            ref={menuButton}
            type="button"
            aria-label="Open navigation menu"
            aria-expanded={menuOpen}
            aria-controls="app-sidebar"
            onClick={() => setMenuOpen(true)}
            className={iconButton}
          >
            <MenuIcon />
          </button>
          <span className="flex items-center gap-2 font-bold text-brand-800">
            <Logo size={24} />
            BrokerFlow Nexus
          </span>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 focus:outline-none sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
