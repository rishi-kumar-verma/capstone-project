import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
import { admin, auditEntry, compliance, mockFetch, renderAt, signIn } from "../test-utils";
import { AuditLogPage } from "./AuditLogPage";

function Location() {
  return <output aria-label="Location">{useLocation().search}</output>;
}

function renderPage(path = "/audit") {
  signIn(compliance);
  return renderAt(
    <Routes>
      <Route
        path="/audit"
        element={
          <>
            <AuditLogPage />
            <Location />
          </>
        }
      />
    </Routes>,
    path,
  );
}

const page = (items: AuditEntry[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

describe("AuditLogPage", () => {
  it("lists events with their outcome in words and a link to the transaction", async () => {
    mockFetch({
      "GET /bff/api/audit": page([
        auditEntry({ eventId: "e-2", actorName: "Avery Finance", role: "finance", action: "transaction.create", outcome: "denied", resourceId: undefined, details: {} }),
        auditEntry({ details: { milestoneId: "m-1", milestone: "Home inspection", evidence: "Report received" } }),
      ]),
    });
    renderPage();
    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    expect(within(rows[0]!).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Time",
      "User",
      "Role",
      "Action",
      "Resource",
      "Outcome",
      "Details",
    ]);
    expect(rows[1]).toHaveTextContent("Avery Finance");
    expect(rows[1]).toHaveTextContent("Transaction opened");
    expect(within(rows[1]!).getByText("Denied")).toBeInTheDocument();
    expect(within(rows[2]!).getByRole("link")).toHaveAttribute("href", "/transactions/d-1");
    expect(rows[2]).toHaveTextContent("Milestone completed");
    expect(rows[2]).toHaveTextContent("Report received");
    expect(within(rows[2]!).getByText("Success")).toBeInTheDocument();
  });

  it("reads its filters from the URL and sends them", async () => {
    const fetch = mockFetch({ "GET /bff/api/audit": page([auditEntry()]) });
    renderPage("/audit?actor=u-finance&outcome=denied&from=2026-12-01&to=2026-12-13&page=2");
    await screen.findByRole("table");
    expect(new URL(String(fetch.mock.calls[0]![0]), "http://x").search).toBe(
      "?actor=u-finance&outcome=denied&from=2026-12-01&to=2026-12-13&page=2",
    );
    expect(screen.getByLabelText("User")).toHaveValue("u-finance");
    expect(screen.getByLabelText("Outcome")).toHaveValue("denied");
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
  });

  it("applies new filters through the URL, back on page 1", async () => {
    mockFetch({ "GET /bff/api/audit": page([auditEntry()]) });
    renderPage("/audit?page=3");
    await screen.findByRole("table");
    await userEvent.selectOptions(screen.getByLabelText("Action"), "milestone.complete");
    await userEvent.selectOptions(screen.getByLabelText("Outcome"), "denied");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByLabelText("Location")).toHaveTextContent("?action=milestone.complete&outcome=denied");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Location")).toBeEmptyDOMElement();
  });

  it("pages through the results", async () => {
    mockFetch({ "GET /bff/api/audit": page([auditEntry()], 45) });
    renderPage();
    expect(await screen.findByText("Page 1 of 3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByLabelText("Location")).toHaveTextContent("?page=2");
  });

  it("says when no events match", async () => {
    mockFetch({ "GET /bff/api/audit": page([]) });
    renderPage();
    expect(await screen.findByText("No events match these filters.")).toBeInTheDocument();
  });

  it("shows an error when the log cannot be read", async () => {
    mockFetch({ "GET /bff/api/audit": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the audit log");
  });

  it.each([
    ["listing.sell", "Listing sold"],
    ["partner.assign", "Partner task assigned"],
    ["partner.update", "Partner task updated"],
    ["partner.manage", "Partner tasks changed"],
    ["partner.read", "Partner tasks viewed"],
  ])("filters by %s, called %s", async (action, label) => {
    const fetch = mockFetch({ "GET /bff/api/audit": page([auditEntry({ action, resourceType: "listing", resourceId: "l-1", details: { address: "12 Harbour St" } })]) });
    renderPage();
    const table = await screen.findByRole("table");
    expect(within(table).getByText(label)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText("Action"), label);
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(String(fetch.mock.calls.at(-1)![0])).toContain(`action=${action}`));
  });

  it("links agents and listings, and names the new actions", async () => {
    mockFetch({
      "GET /bff/api/audit": {
        body: {
          items: [
            auditEntry({ eventId: "e-1", source: "property-go", action: "listing.publish", resourceType: "listing", resourceId: "l-1", details: { address: "12 Harbour St, Austin, TX 78701" } }),
            auditEntry({ eventId: "e-2", source: "backoffice-go", action: "agent.onboard", resourceType: "agent", resourceId: "a-1", details: { name: "Riley Agent", email: "agent@brokerflow.example" } }),
          ],
          page: { page: 1, pageSize: 20, total: 2 },
        },
      },
    });
    signIn(admin);
    renderAt(<AuditLogPage />, "/audit");
    expect(await screen.findByRole("link", { name: "12 Harbour St, Austin, TX 78701" })).toHaveAttribute("href", "/listings/l-1");
    expect(screen.getByRole("link", { name: "Riley Agent" })).toHaveAttribute("href", "/agents/a-1");
    expect(screen.getAllByText("Listing published").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Agent onboarded").length).toBeGreaterThan(0);
  });
});
