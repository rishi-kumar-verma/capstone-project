import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ComplianceFileSummary } from "../api";
import { compliance, mockFetch, renderAt, signIn } from "../test-utils";
import { ComplianceReviewsPage } from "./ComplianceReviewsPage";

const FILES = "GET /bff/api/compliance/files";
const summary = (over: Partial<ComplianceFileSummary> = {}): ComplianceFileSummary => ({
  transactionId: "d-1",
  address: "12 Harbour St",
  closingDate: "2027-02-15",
  state: "needs_review",
  readyItems: 2,
  acceptedItems: 3,
  totalItems: 6,
  ...over,
});
const page = (items: ComplianceFileSummary[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

function renderPage(path = "/compliance") {
  signIn(compliance);
  return renderAt(<ComplianceReviewsPage />, path);
}
const lastUrl = (fetch: ReturnType<typeof mockFetch>) => String(fetch.mock.calls.at(-1)![0]);

describe("ComplianceReviewsPage", () => {
  it("lists the files that need review, each linked to its documents", async () => {
    const fetch = mockFetch({ [FILES]: page([summary(), summary({ transactionId: "d-2", address: "7 Oak Ave", state: "waiting", readyItems: 0, acceptedItems: 0 })]) });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St" });
    expect(link).toHaveAttribute("href", "/transactions/d-1#documents");
    const row = within(link.closest("tr")!);
    expect(row.getByText("Feb 15, 2027")).toBeInTheDocument();
    expect(row.getByText("Needs review")).toBeInTheDocument();
    expect(row.getByText("2 to review, 3 of 6 accepted")).toBeInTheDocument();
    expect(screen.getByText("0 of 6 accepted")).toBeInTheDocument();
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?state=needs_review&page=1&pageSize=20");
    expect(screen.getByLabelText("State")).toHaveValue("needs_review");
  });

  it("keeps the state filter and the page in the URL", async () => {
    const fetch = mockFetch({ [FILES]: page([summary()], 45) });
    renderPage("/compliance?state=waiting");
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toContain("state=waiting");

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?state=waiting&page=2&pageSize=20");

    await userEvent.selectOptions(screen.getByLabelText("State"), "All");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?page=1&pageSize=20");
  });

  it.each([
    ["/compliance", "Nothing needs review right now."],
    ["/compliance?state=approved", "No files are in this state."],
    ["/compliance?state=all", "No checklist has been generated yet."],
  ])("says so when %s is empty", async (path, message) => {
    mockFetch({ [FILES]: page([]) });
    renderPage(path);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("opens the last page when the page asked for is past the end", async () => {
    const fetch = mockFetch({
      [FILES]: ({ url }) => (url.includes("page=2") ? page([], 5, 2) : page([summary()], 5, 1)),
    });
    let showedEmpty = false;
    renderPage("/compliance?page=2");
    const observer = new MutationObserver(() => {
      if (screen.queryByText("Nothing needs review right now.")) showedEmpty = true;
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    expect(await screen.findByRole("link", { name: "12 Harbour St" })).toBeInTheDocument();
    observer.disconnect();
    expect(showedEmpty).toBe(false);
    expect(fetch.mock.calls.map((call) => String(call[0]))).toEqual([
      "/bff/api/compliance/files?state=needs_review&page=2&pageSize=20",
      "/bff/api/compliance/files?state=needs_review&page=1&pageSize=20",
    ]);
  });

  it.each([
    ["?page=-2"],
    ["?page=1.5"],
    ["?state=foo"],
    ["?state="],
  ])("asks for a page and state that exist, for %s", async (query) => {
    const fetch = mockFetch({ [FILES]: page([summary()]) });
    renderPage(`/compliance${query}`);
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?state=needs_review&page=1&pageSize=20");
    expect(screen.getByLabelText("State")).toHaveValue("needs_review");
  });

  it("says when the list can't be loaded", async () => {
    mockFetch({ [FILES]: { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the compliance files: A backing service is unavailable");
  });
});
