import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SessionContext } from "../session";
import { coordinator, flags, mockFetch, renderAt, sampleTransaction } from "../test-utils";
import { TransactionsPage } from "./TransactionsPage";

const session = { user: coordinator, flags, loading: false, login: async () => undefined, logout: async () => undefined };

function renderPage(path = "/transactions") {
  return renderAt(
    <SessionContext.Provider value={session}>
      <TransactionsPage />
    </SessionContext.Provider>,
    path,
  );
}

describe("TransactionsPage", () => {
  it("lists transactions with progress and attention counts", async () => {
    mockFetch({ "GET /bff/api/transactions": { body: { items: [sampleTransaction()], page: { page: 1, pageSize: 20, total: 1 } } } });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St" });
    expect(link).toHaveAttribute("href", "/transactions/d-1");
    const row = link.closest("tr")!;
    expect(within(row).getByText("1 of 6")).toBeInTheDocument();
    expect(within(row).getByText("1 at risk")).toBeInTheDocument();
    expect(within(row).getByText("Feb 15, 2027")).toBeInTheDocument();
  });

  it("filters through the URL and pages", async () => {
    const fetch = mockFetch({
      "GET /bff/api/transactions": ({ url }) => ({
        body: { items: [sampleTransaction()], page: { page: url.includes("page=2") ? 2 : 1, pageSize: 20, total: 45 } },
      }),
    });
    renderPage("/transactions?q=harbour");
    expect(await screen.findByLabelText("Search")).toHaveValue("harbour");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "closed");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Page 1 of 3");
    expect(String(fetch.mock.calls.at(-1)![0])).toContain("q=harbour&status=closed");

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page 2 of 3")).toBeInTheDocument();
  });

  it("shows an empty state and errors", async () => {
    mockFetch({ "GET /bff/api/transactions": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } });
    renderPage();
    expect(await screen.findByText(/no transactions yet/i)).toBeInTheDocument();
  });

  it("shows load errors", async () => {
    mockFetch({ "GET /bff/api/transactions": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("A backing service is unavailable");
  });
});
