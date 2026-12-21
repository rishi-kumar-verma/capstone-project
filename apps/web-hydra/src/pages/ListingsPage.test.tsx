import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, coordinator, mockFetch, renderAt, sampleListing, signIn } from "../test-utils";
import { ListingsPage } from "./ListingsPage";

const page = (items = [sampleListing()]) => ({ body: { items, page: { page: 1, pageSize: 20, total: items.length } } });

function renderPage(user: User = agent, path = "/listings") {
  signIn(user);
  return renderAt(<ListingsPage />, path);
}

describe("ListingsPage", () => {
  it("lists address, asking price, status, agent and offers", async () => {
    mockFetch({ "GET /bff/api/listings": page([sampleListing({ status: "under_contract", offerCount: 2 })]) });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St, Austin, TX 78701" });
    expect(link).toHaveAttribute("href", "/listings/l-1");
    const row = link.closest("tr")!;
    expect(within(row).getByText("$512,000")).toBeInTheDocument();
    expect(within(row).getByText("Under contract")).toBeInTheDocument();
    expect(within(row).getByText("Riley Agent")).toBeInTheDocument();
    expect(within(row).getByText("2")).toBeInTheDocument();
  });

  it("offers registering to roles that may write listings", async () => {
    mockFetch({ "GET /bff/api/listings": page() });
    renderPage(agent);
    expect(await screen.findByRole("link", { name: "Register property" })).toHaveAttribute("href", "/listings/new");
  });

  it("coordinators read listings only", async () => {
    mockFetch({ "GET /bff/api/listings": page() });
    renderPage(coordinator);
    await screen.findByRole("link", { name: /12 Harbour St/ });
    expect(screen.queryByRole("link", { name: "Register property" })).not.toBeInTheDocument();
  });

  it("filters by status through the URL", async () => {
    const fetch = mockFetch({ "GET /bff/api/listings": page() });
    renderPage();
    await screen.findByRole("link", { name: /12 Harbour St/ });
    await userEvent.selectOptions(screen.getByLabelText("Status"), "draft");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: /12 Harbour St/ });
    expect(String(fetch.mock.calls.at(-1)![0])).toBe("/bff/api/listings?status=draft&page=1&pageSize=20");
  });

  it("shows a sold listing and filters by Sold", async () => {
    const fetch = mockFetch({ "GET /bff/api/listings": page([sampleListing({ status: "sold" })]) });
    renderPage();
    const row = (await screen.findByRole("link", { name: /12 Harbour St/ })).closest("tr")!;
    expect(within(row).getByText("Sold")).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Status"), "sold");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: /12 Harbour St/ });
    expect(String(fetch.mock.calls.at(-1)![0])).toBe("/bff/api/listings?status=sold&page=1&pageSize=20");
  });

  it("says so when there are no listings", async () => {
    mockFetch({ "GET /bff/api/listings": page([]) });
    renderPage();
    expect(await screen.findByText("No listings yet.")).toBeInTheDocument();
  });
});
