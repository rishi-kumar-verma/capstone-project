import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Commission } from "../api";
import { finance, mockFetch, renderAt, sampleCommission, signIn } from "../test-utils";
import { CommissionsPage } from "./CommissionsPage";

const LIST = "GET /bff/api/commissions";
const page = (items: Commission[], total = items.length) => ({ body: { items, page: { page: 1, pageSize: 20, total } } });
const lastUrl = (fetch: ReturnType<typeof mockFetch>) => String(fetch.mock.calls.at(-1)![0]);

function renderPage(path = "/commissions") {
  signIn(finance);
  return renderAt(<CommissionsPage />, path);
}

describe("CommissionsPage", () => {
  it("lists commissions with a link to each transaction", async () => {
    const fetch = mockFetch({ [LIST]: page([sampleCommission({ status: "submitted" })]) });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St" });
    expect(link).toHaveAttribute("href", "/transactions/d-1");
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Property", "Agent", "Gross", "Agent net", "Status", "Prepared"]);
    expect(within(link.closest("tr")!).getAllByRole("cell").map((c) => c.textContent)).toEqual([
      "12 Harbour St",
      "Riley Agent",
      "$15,000.00",
      "$10,105.00",
      "Waiting for approval",
      "Feb 20, 2027",
    ]);
    expect(lastUrl(fetch)).toBe("/bff/api/commissions?page=1&pageSize=20");
  });

  it("filters by status and keeps it in the URL", async () => {
    const fetch = mockFetch({ [LIST]: page([sampleCommission()]) });
    renderPage();
    await screen.findByRole("link", { name: "12 Harbour St" });
    const select = screen.getByLabelText("Status");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All",
      "Draft",
      "Waiting for approval",
      "Approved",
      "Rejected",
      "Payouts generated",
      "Paid",
    ]);
    await userEvent.selectOptions(select, "approved");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/commissions?status=approved&page=1&pageSize=20");
  });

  it("says when there are none", async () => {
    mockFetch({ [LIST]: page([]) });
    renderPage();
    expect(await screen.findByText("No commissions yet.")).toBeInTheDocument();
  });
});
