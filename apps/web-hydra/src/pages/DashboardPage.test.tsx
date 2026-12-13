import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { TransactionStats, User } from "../api";
import { agent, coordinator, finance, mockFetch, renderAt, signIn } from "../test-utils";
import { DashboardPage } from "./DashboardPage";

const stats: TransactionStats = {
  byStatus: { active: 3, closed: 1, cancelled: 0 },
  milestonesByHealth: { on_track: 9, at_risk: 2, overdue: 1, complete: 6 },
};
const empty: TransactionStats = {
  byStatus: { active: 0, closed: 0, cancelled: 0 },
  milestonesByHealth: { on_track: 0, at_risk: 0, overdue: 0, complete: 0 },
};

function renderPage(user: User = coordinator) {
  signIn(user);
  return renderAt(<DashboardPage />, "/dashboard");
}

function rowsOf(table: HTMLElement) {
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.textContent));
}

describe("DashboardPage", () => {
  it("leads with the headline numbers", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { body: stats } });
    renderPage();
    const tiles = await screen.findByRole("list", { name: "Headline numbers" });
    expect(within(tiles).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Active transactions3",
      "Closed1",
      "Milestones at risk2",
      "Overdue milestones1",
    ]);
  });

  it("charts transactions by status, with a data table", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { body: stats } });
    renderPage();
    const figure = await screen.findByRole("figure", { name: "Transactions by status" });
    const toggle = within(figure).getByRole("button", { name: "Show data table for Transactions by status" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const table = within(figure).getByRole("table", { name: "Transactions by status" });
    expect(rowsOf(table)).toEqual([
      ["Active", "3"],
      ["Closed", "1"],
      ["Cancelled", "0"],
    ]);
    await userEvent.click(within(figure).getByRole("button", { name: "Hide data table for Transactions by status" }));
    expect(within(figure).queryByRole("table")).not.toBeInTheDocument();
  });

  it("charts milestones by health with the badge labels", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { body: stats } });
    renderPage();
    const figure = await screen.findByRole("figure", { name: "Milestones by health" });
    await userEvent.click(within(figure).getByRole("button", { name: /show data table/i }));
    expect(rowsOf(within(figure).getByRole("table"))).toEqual([
      ["On track", "9"],
      ["At risk", "2"],
      ["Overdue", "1"],
      ["Complete", "6"],
    ]);
  });

  it("says whose transactions an agent is looking at", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { body: stats } });
    renderPage(agent);
    expect(await screen.findByText("Transactions where you are the buyer's or listing agent.")).toBeInTheDocument();
  });

  it("shows an empty state, with a way to start", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { body: empty } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "No transactions yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New transaction" })).toHaveAttribute("href", "/transactions/new");
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
  });

  it("offers no New transaction link to read-only roles", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { body: empty } });
    renderPage(finance);
    await screen.findByRole("heading", { name: "No transactions yet" });
    expect(screen.queryByRole("link", { name: "New transaction" })).not.toBeInTheDocument();
  });

  it("shows load errors", async () => {
    mockFetch({ "GET /bff/api/transactions/stats": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("A backing service is unavailable");
  });
});
