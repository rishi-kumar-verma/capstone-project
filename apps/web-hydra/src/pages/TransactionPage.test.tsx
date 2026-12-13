import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { coordinator, finance, flags, milestone, mockFetch, renderAt, sampleTransaction, signIn } from "../test-utils";
import { TransactionPage } from "./TransactionPage";

function renderPage(user = coordinator) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/transactions/:id" element={<TransactionPage />} />
    </Routes>,
    "/transactions/d-1",
  );
}

const view = { transaction: sampleTransaction(), flags: { ...flags, milestoneEvidence: false }, experiments: { "timeline-layout": "compact" } };

describe("TransactionPage", () => {
  it("shows the transaction header, parties and timeline", async () => {
    mockFetch({ "GET /bff/views/transaction/d-1": { body: view } });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "12 Harbour St" })).toBeInTheDocument();
    expect(screen.getByText("Alex Buyer")).toBeInTheDocument();
    expect(screen.getByText("1 of 6 done")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Milestones" })).toHaveAttribute("data-layout", "compact");
  });

  it.each([
    ["active", "1 at risk"],
    ["closed", "None, transaction closed"],
    ["cancelled", "None, transaction cancelled"],
  ] as const)("says what needs attention on a %s transaction", async (status, expected) => {
    // The sample still has an at-risk milestone: only an active transaction needs anyone's attention.
    const transaction = sampleTransaction({ status, summary: { total: 6, done: 1, atRisk: 1, overdue: 0 } });
    mockFetch({ "GET /bff/views/transaction/d-1": { body: { ...view, transaction } } });
    renderPage();
    const label = await screen.findByText("Attention", { selector: "dt" });
    expect(label.nextElementSibling).toHaveTextContent(expected);
  });

  it("marks a milestone done and shows the updated transaction", async () => {
    const updated = sampleTransaction({
      milestones: sampleTransaction().milestones.map((m) =>
        m.type === "inspection" ? milestone("inspection", { status: "done", health: "complete", dueDate: "2027-01-14" }) : m,
      ),
      summary: { total: 6, done: 2, atRisk: 1, overdue: 0 },
    });
    const fetch = mockFetch({
      "GET /bff/views/transaction/d-1": { body: view },
      "POST /bff/api/transactions/d-1/milestones/m-inspection/complete": { body: updated },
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
      "GET /bff/views/transaction/d-1": { body: view },
      "POST /bff/api/transactions/d-1/milestones/m-inspection/complete": {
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
    mockFetch({ "GET /bff/views/transaction/d-1": { body: view } });
    renderPage(finance);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button", { name: /mark done/i })).not.toBeInTheDocument();
  });

  it("shows not found", async () => {
    mockFetch({ "GET /bff/views/transaction/d-1": { status: 404, body: { error: { code: "not_found", message: "transaction d-1 not found" } } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Transaction not found" })).toBeInTheDocument();
  });
});
