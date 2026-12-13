import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { SessionContext } from "../session";
import { coordinator, finance, flags, milestone, mockFetch, renderAt, sampleDeal } from "../test-utils";
import { DealPage } from "./DealPage";

function renderPage(user = coordinator) {
  const session = { user, flags, loading: false, login: async () => undefined, logout: async () => undefined };
  return renderAt(
    <SessionContext.Provider value={session}>
      <Routes>
        <Route path="/deals/:id" element={<DealPage />} />
      </Routes>
    </SessionContext.Provider>,
    "/deals/d-1",
  );
}

const view = { deal: sampleDeal(), flags: { ...flags, milestoneEvidence: false }, experiments: { "timeline-layout": "compact" } };

describe("DealPage", () => {
  it("shows the deal header, parties and timeline", async () => {
    mockFetch({ "GET /bff/views/deal/d-1": { body: view } });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "12 Harbour St" })).toBeInTheDocument();
    expect(screen.getByText("Alex Buyer")).toBeInTheDocument();
    expect(screen.getByText("1 of 6 done")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Milestones" })).toHaveClass("timeline--compact");
  });

  it("marks a milestone done and shows the updated deal", async () => {
    const updated = sampleDeal({
      milestones: sampleDeal().milestones.map((m) =>
        m.type === "inspection" ? milestone("inspection", { status: "done", health: "complete", dueDate: "2027-01-14" }) : m,
      ),
      summary: { total: 6, done: 2, atRisk: 1, overdue: 0 },
    });
    const fetch = mockFetch({
      "GET /bff/views/deal/d-1": { body: view },
      "POST /bff/api/deals/d-1/milestones/m-inspection/complete": { body: updated },
    });
    renderPage();
    const row = (await screen.findByRole("heading", { name: "Home inspection" })).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
    expect(await screen.findByText("2 of 6 done")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Home inspection marked done");
    expect(JSON.parse(String(fetch.mock.calls[1]![1]!.body))).toEqual({});
  });

  it("explains conflicts from the service", async () => {
    mockFetch({
      "GET /bff/views/deal/d-1": { body: view },
      "POST /bff/api/deals/d-1/milestones/m-inspection/complete": {
        status: 409,
        body: { error: { code: "conflict", message: "milestone has open dependencies" } },
      },
    });
    renderPage();
    const row = (await screen.findByRole("heading", { name: "Home inspection" })).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("milestone has open dependencies");
  });

  it("is read-only for other roles", async () => {
    mockFetch({ "GET /bff/views/deal/d-1": { body: view } });
    renderPage(finance);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: /mark done/i })).not.toBeInTheDocument();
  });

  it("shows not found", async () => {
    mockFetch({ "GET /bff/views/deal/d-1": { status: 404, body: { error: { code: "not_found", message: "deal d-1 not found" } } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Deal not found" })).toBeInTheDocument();
  });
});
