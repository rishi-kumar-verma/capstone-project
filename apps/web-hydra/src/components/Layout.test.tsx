import { screen, within } from "@testing-library/react";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { admin, agent, coordinator, finance, flags, renderAt, signIn } from "../test-utils";
import { Layout } from "./Layout";

function navLinks(user: User, flagOverrides: Record<string, boolean> = {}) {
  signIn(user, { flags: { ...flags, ...flagOverrides } });
  renderAt(
    <Routes>
      <Route element={<Layout />}>
        <Route path="/transactions" element={<p>page</p>} />
      </Route>
    </Routes>,
    "/transactions",
  );
  const nav = screen.getByRole("navigation", { name: "Main" });
  return within(nav)
    .getAllByRole("link")
    .map((link) => link.textContent);
}

describe("Layout navigation", () => {
  it("follows each role's permissions", () => {
    expect(navLinks(coordinator)).toEqual(["Transactions", "Dashboard", "New transaction"]);
  });

  it("finance reads only", () => {
    expect(navLinks(finance)).toEqual(["Transactions", "Dashboard"]);
  });

  it("agents can open their own transactions", () => {
    expect(navLinks(agent)).toEqual(["Transactions", "Dashboard", "New transaction"]);
  });

  it("admins see System while its flag is on", () => {
    expect(navLinks(admin)).toEqual(["Transactions", "Dashboard", "System"]);
  });

  it("hides System when its flag is off", () => {
    expect(navLinks(admin, { systemStatusPage: false })).toEqual(["Transactions", "Dashboard"]);
  });

  it("shows who is signed in, with a skip link to the main content", () => {
    navLinks(finance);
    expect(screen.getByText("Avery Finance")).toBeInTheDocument();
    expect(screen.getByText("Finance")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
  });
});
