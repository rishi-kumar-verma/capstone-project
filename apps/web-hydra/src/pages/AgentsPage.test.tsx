import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { broker, mockFetch, officeManager, renderAt, sampleAgent, signIn } from "../test-utils";
import { AgentsPage } from "./AgentsPage";

const page = (items = [sampleAgent()], extra = {}) => ({ body: { items, page: { page: 1, pageSize: 20, total: items.length, ...extra } } });

function renderPage(user: User = officeManager, path = "/agents") {
  signIn(user);
  return renderAt(<AgentsPage />, path);
}

describe("AgentsPage", () => {
  it("lists agents with their office, license and both statuses as words", async () => {
    mockFetch({ "GET /bff/api/agents": page([sampleAgent(), sampleAgent({ id: "a-2", name: "Casey Lister", status: "active", license: { ...sampleAgent().license, status: "verified" } })]) });
    renderPage();
    const riley = await screen.findByRole("link", { name: "Riley Agent" });
    expect(riley).toHaveAttribute("href", "/agents/a-1");
    const row = riley.closest("tr")!;
    expect(within(row).getByText("Downtown")).toBeInTheDocument();
    expect(within(row).getByText("TX TX-0612345")).toBeInTheDocument();
    expect(within(row).getByText("Expires Jun 30, 2028")).toBeInTheDocument();
    expect(within(row).getByText("Onboarding")).toBeInTheDocument();
    expect(within(row).getByText("Pending")).toBeInTheDocument();
    const casey = screen.getByRole("link", { name: "Casey Lister" }).closest("tr")!;
    expect(within(casey).getByText("Active")).toBeInTheDocument();
    expect(within(casey).getByText("Verified")).toBeInTheDocument();
  });

  it("offers onboarding only to roles that may onboard", async () => {
    mockFetch({ "GET /bff/api/agents": page() });
    renderPage(officeManager);
    expect(await screen.findByRole("link", { name: "Onboard agent" })).toHaveAttribute("href", "/agents/new");
  });

  it("brokers read the list without the onboard button", async () => {
    mockFetch({ "GET /bff/api/agents": page() });
    renderPage(broker);
    await screen.findByRole("link", { name: "Riley Agent" });
    expect(screen.queryByRole("link", { name: "Onboard agent" })).not.toBeInTheDocument();
  });

  it("keeps the search and status in the URL and pages on the server", async () => {
    const fetch = mockFetch({
      "GET /bff/api/agents": ({ url }) => page([sampleAgent()], { page: url.includes("page=2") ? 2 : 1, total: 30 }),
    });
    renderPage(officeManager, "/agents?q=riley");
    expect(await screen.findByLabelText("Search")).toHaveValue("riley");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "active");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Page 1 of 2");
    expect(String(fetch.mock.calls.at(-1)![0])).toBe("/bff/api/agents?q=riley&status=active&page=1&pageSize=20");
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page 2 of 2")).toBeInTheDocument();
  });

  it("says so when there are no agents", async () => {
    mockFetch({ "GET /bff/api/agents": page([]) });
    renderPage();
    expect(await screen.findByText("No agents yet.")).toBeInTheDocument();
  });

  it("shows a failure as an alert", async () => {
    mockFetch({ "GET /bff/api/agents": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load agents: A backing service is unavailable");
  });
});
