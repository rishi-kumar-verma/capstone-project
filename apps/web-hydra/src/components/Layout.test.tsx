import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { User } from "../api";
import { admin, agent, broker, compliance, coordinator, finance, flags, officeManager, renderAt, signIn } from "../test-utils";
import { Layout } from "./Layout";

function renderLayout(user: User, flagOverrides: Record<string, boolean> = {}) {
  signIn(user, { flags: { ...flags, ...flagOverrides } });
  return renderAt(
    <Routes>
      <Route element={<Layout />}>
        <Route path="/transactions" element={<p>page</p>} />
        <Route path="*" element={<p>other page</p>} />
      </Route>
    </Routes>,
    "/transactions",
  );
}

function navLinks(user: User, flagOverrides: Record<string, boolean> = {}) {
  renderLayout(user, flagOverrides);
  const nav = screen.getByRole("navigation", { name: "Main" });
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent);
}

describe("Layout navigation", () => {
  it("follows each role's permissions", () => {
    expect(navLinks(coordinator)).toEqual(["Transactions", "Dashboard", "Partner tasks", "Listings", "New transaction"]);
  });

  it("the compliance reviewer gets the review list", () => {
    expect(navLinks(compliance)).toEqual(["Transactions", "Dashboard", "Compliance reviews", "Audit log"]);
  });

  it("finance reads transactions and works the commissions", () => {
    expect(navLinks(finance)).toEqual(["Transactions", "Dashboard", "Commissions", "Commission plans"]);
  });

  it("agents can open their own transactions and list their own properties", () => {
    expect(navLinks(agent)).toEqual(["Transactions", "Dashboard", "Commissions", "Commission plans", "Listings", "New transaction"]);
  });

  it("puts Partner tasks after Compliance reviews", () => {
    signIn(coordinator, { permissions: { "compliance:review": "all", "partner:read": "all", "agent:read": "all" } });
    renderAt(<Layout />);
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Compliance reviews", "Partner tasks", "Agents"]);
    expect(links[1]).toHaveAttribute("href", "/partner-tasks");
  });

  it("office managers see partner tasks, agents and listings", () => {
    expect(navLinks(officeManager)).toEqual(["Transactions", "Dashboard", "Partner tasks", "Agents", "Listings", "System"]);
  });

  it("admins see System while its flag is on", () => {
    expect(navLinks(admin)).toEqual(["Transactions", "Dashboard", "Partner tasks", "Commissions", "Commission plans", "Agents", "Listings", "Audit log", "System"]);
  });

  it("hides System when its flag is off", () => {
    expect(navLinks(admin, { systemStatusPage: false })).toEqual(["Transactions", "Dashboard", "Partner tasks", "Commissions", "Commission plans", "Agents", "Listings", "Audit log"]);
  });

  it("shows who is signed in, with a skip link to the main content", () => {
    navLinks(finance);
    expect(screen.getByText("Avery Finance")).toBeInTheDocument();
    expect(screen.getByText("Finance")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
  });
});

describe("Layout sidebar", () => {
  const sidebar = () => document.getElementById("app-sidebar") as HTMLElement;

  it("puts the main navigation and the signed-in user in the sidebar", () => {
    renderLayout(coordinator);
    const side = within(sidebar());
    expect(side.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(side.getByText("Casey Coordinator")).toBeInTheDocument();
    expect(side.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("collapses to icons, keeps every link named, and remembers the choice", async () => {
    const user = userEvent.setup();
    const { unmount } = renderLayout(coordinator);
    expect(sidebar()).toHaveAttribute("data-collapsed", "false");

    await user.click(screen.getByRole("button", { name: "Collapse navigation" }));

    expect(sidebar()).toHaveAttribute("data-collapsed", "true");
    const toggle = screen.getByRole("button", { name: "Expand navigation" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", "app-sidebar");
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Dashboard" })).toHaveAttribute("title", "Dashboard");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();

    unmount();
    renderLayout(coordinator);
    expect(sidebar()).toHaveAttribute("data-collapsed", "true");

    await user.click(screen.getByRole("button", { name: "Expand navigation" }));
    expect(sidebar()).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByRole("button", { name: "Collapse navigation" })).toHaveAttribute("aria-expanded", "true");
  });

  it("works without storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });
    const user = userEvent.setup();
    renderLayout(coordinator);
    expect(sidebar()).toHaveAttribute("data-collapsed", "false");
    // Collapsing still works for this page view; it just isn't remembered.
    await user.click(screen.getByRole("button", { name: "Collapse navigation" }));
    expect(sidebar()).toHaveAttribute("data-collapsed", "true");
  });

  it("opens as a menu on small screens and closes with Escape, the close button or a link", async () => {
    const user = userEvent.setup();
    renderLayout(coordinator);
    const menu = screen.getByRole("button", { name: "Open navigation menu" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(sidebar()).toHaveAttribute("data-open", "false");

    await user.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(sidebar()).toHaveAttribute("data-open", "true");
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Transactions" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(sidebar()).toHaveAttribute("data-open", "false");
    expect(menu).toHaveFocus();

    await user.click(menu);
    await user.click(screen.getByRole("button", { name: "Close navigation menu" }));
    expect(sidebar()).toHaveAttribute("data-open", "false");

    await user.click(menu);
    await user.click(within(nav).getByRole("link", { name: "Dashboard" }));
    expect(sidebar()).toHaveAttribute("data-open", "false");
  });

  it("closes the menu when the backdrop is clicked", async () => {
    const user = userEvent.setup();
    renderLayout(coordinator);
    await user.click(screen.getByRole("button", { name: "Open navigation menu" }));
    await user.click(screen.getByTestId("sidebar-backdrop"));
    expect(sidebar()).toHaveAttribute("data-open", "false");
  });
});


describe("Layout commission links", () => {
  it.each([
    ["finance", finance],
    ["the managing broker", broker],
    ["the admin", admin],
    ["the agent", agent],
  ])("shows Commissions and Commission plans to %s", (_name, user) => {
    const links = navLinks(user);
    expect(links).toContain("Commissions");
    expect(links.indexOf("Commission plans")).toBe(links.indexOf("Commissions") + 1);
  });

  it("hides them from the coordinator", () => {
    const links = navLinks(coordinator);
    expect(links).not.toContain("Commissions");
    expect(links).not.toContain("Commission plans");
  });

  it("puts them after Partner tasks", () => {
    signIn(coordinator, { permissions: { "partner:read": "all", "commission:read": "all", "agent:read": "all" } });
    renderAt(<Layout />);
    const links = within(screen.getByRole("navigation", { name: "Main" })).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual(["Partner tasks", "Commissions", "Commission plans", "Agents"]);
  });
});
