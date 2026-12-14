import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { coordinator, finance, mockFetch, renderAt, sampleTransaction, signIn } from "../test-utils";
import { TransactionsPage } from "./TransactionsPage";

function renderPage(path = "/transactions", user: User = coordinator) {
  signIn(user);
  return renderAt(<TransactionsPage />, path);
}

const page = (items = [sampleTransaction()], extra = {}) => ({
  body: { items, page: { page: 1, pageSize: 20, total: items.length, ...extra } },
});

const three = [
  sampleTransaction({ id: "a", propertyAddress: "1 Oak Ave", office: "Uptown", closingDate: "2027-03-01" }),
  sampleTransaction({ id: "b", propertyAddress: "2 Elm St", office: "Downtown", closingDate: "2027-01-20" }),
  sampleTransaction({
    id: "c",
    propertyAddress: "3 Pine Rd",
    office: "Harbour",
    closingDate: "2027-02-10",
    status: "closed",
    milestones: sampleTransaction().milestones.map((m) => ({ ...m, status: "done", health: "complete" })),
    summary: { total: 6, done: 6, atRisk: 0, overdue: 0 },
  }),
];

function addresses() {
  return screen.getAllByRole("row").slice(1).map((row) => within(row).getByRole("link").textContent);
}

describe("TransactionsPage", () => {
  it("lists address, office, status, next milestone, progress and closing date", async () => {
    mockFetch({ "GET /bff/api/transactions": page() });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St" });
    expect(link).toHaveAttribute("href", "/transactions/d-1");
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual([
      "Address",
      "Office",
      "Status",
      "Next milestone",
      "Progress",
      "Closing date",
    ]);
    const row = link.closest("tr")!;
    expect(within(row).getByText("Downtown")).toBeInTheDocument();
    expect(within(row).getByText("Active")).toBeInTheDocument();
    expect(within(row).getByText("Home inspection")).toBeInTheDocument();
    expect(within(row).getByText("1 of 6")).toBeInTheDocument();
    expect(within(row).getByText("Feb 15, 2027")).toBeInTheDocument();
  });

  it("says when every milestone is done", async () => {
    mockFetch({ "GET /bff/api/transactions": page([three[2]!]) });
    renderPage();
    const row = (await screen.findByRole("link", { name: "3 Pine Rd" })).closest("tr")!;
    expect(within(row).getByText("All done")).toBeInTheDocument();
    expect(within(row).getByText("6 of 6")).toBeInTheDocument();
  });

  it("sorts the current page by closing date", async () => {
    mockFetch({ "GET /bff/api/transactions": page(three) });
    renderPage();
    await screen.findByRole("link", { name: "1 Oak Ave" });
    expect(addresses()).toEqual(["1 Oak Ave", "2 Elm St", "3 Pine Rd"]);

    const header = screen.getByRole("columnheader", { name: /closing date/i });
    await userEvent.click(within(header).getByRole("button"));
    expect(header).toHaveAttribute("aria-sort", "ascending");
    expect(addresses()).toEqual(["2 Elm St", "3 Pine Rd", "1 Oak Ave"]);

    await userEvent.click(within(header).getByRole("button"));
    expect(header).toHaveAttribute("aria-sort", "descending");
    expect(addresses()).toEqual(["1 Oak Ave", "3 Pine Rd", "2 Elm St"]);
  });

  it("keeps the filters and page in the URL", async () => {
    const fetch = mockFetch({
      "GET /bff/api/transactions": ({ url }) => page([sampleTransaction()], { page: url.includes("page=2") ? 2 : 1, total: 45 }),
    });
    const listCalls = () => fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/bff/api/transactions"));
    renderPage("/transactions?q=harbour&status=active");
    expect(await screen.findByLabelText("Search")).toHaveValue("harbour");
    expect(screen.getByLabelText("Status")).toHaveValue("active");
    expect(listCalls()[0]).toBe("/bff/api/transactions?q=harbour&status=active&page=1&pageSize=20");

    await userEvent.selectOptions(screen.getByLabelText("Status"), "closed");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Page 1 of 3");
    expect(listCalls().at(-1)).toContain("q=harbour&status=closed&page=1");

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page 2 of 3")).toBeInTheDocument();
    expect(listCalls().at(-1)).toContain("q=harbour&status=closed&page=2");
    await userEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(await screen.findByText("Page 1 of 3")).toBeInTheDocument();
  });

  it("offers New transaction only with transaction:create", async () => {
    mockFetch({ "GET /bff/api/transactions": page() });
    renderPage("/transactions", finance);
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(screen.queryByRole("link", { name: "New transaction" })).not.toBeInTheDocument();
  });

  it("shows empty states", async () => {
    mockFetch({ "GET /bff/api/transactions": page([]) });
    renderPage();
    expect(await screen.findByText("No transactions yet.")).toBeInTheDocument();
  });

  it("says when filters match nothing", async () => {
    mockFetch({ "GET /bff/api/transactions": page([]) });
    renderPage("/transactions?status=cancelled");
    expect(await screen.findByText("No transactions match these filters.")).toBeInTheDocument();
  });

  it("shows load errors", async () => {
    mockFetch({ "GET /bff/api/transactions": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("A backing service is unavailable");
  });
});

