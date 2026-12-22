import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import {
  closingReadiness,
  complianceFile,
  coordinator,
  finance,
  flags,
  milestone,
  mockFetch,
  partnerTask,
  renderAt,
  sampleTransaction,
  signIn,
} from "../test-utils";
import { ACTIVITY_RELOAD_MS, TransactionPage } from "./TransactionPage";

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
const noActivity = { "GET /bff/api/transactions/d-1/activity": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } };

describe("TransactionPage", () => {
  it("shows the transaction header, parties and timeline", async () => {
    mockFetch({ "GET /bff/views/transaction/d-1": { body: view }, ...noActivity });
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
    mockFetch({ "GET /bff/views/transaction/d-1": { body: { ...view, transaction } }, ...noActivity });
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
      ...noActivity,
      "POST /bff/api/transactions/d-1/milestones/m-inspection/complete": { body: updated },
    });
    renderPage();
    const row = (await screen.findByRole("heading", { name: "Home inspection" })).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
    expect(await screen.findByText("2 of 6 done")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Home inspection marked done");
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({});
  });

  it("shows Activity below the milestones and reloads it 2 s after the user's change", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetch = mockFetch({
        "GET /bff/views/transaction/d-1": { body: view },
        ...noActivity,
        "POST /bff/api/transactions/d-1/milestones/m-inspection/complete": { body: sampleTransaction() },
      });
      renderPage();
      expect(await screen.findByRole("heading", { name: "Activity" })).toBeInTheDocument();
      expect(await screen.findByText("No activity yet.")).toBeInTheDocument();
      const activityCalls = () => fetch.mock.calls.filter(([url]) => String(url).includes("/activity")).length;
      expect(activityCalls()).toBe(1);

      const row = (await screen.findByRole("heading", { name: "Home inspection" })).closest("li")!;
      await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
      await screen.findByText("Home inspection marked done");
      expect(activityCalls()).toBe(1);
      await vi.advanceTimersByTimeAsync(ACTIVITY_RELOAD_MS);
      await waitFor(() => expect(activityCalls()).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the sections in order, and reloads Activity straight after a change to the documents", async () => {
    const fetch = mockFetch({
      "GET /bff/views/transaction/d-1": { body: view },
      ...noActivity,
      "POST /bff/api/transactions/d-1/checklist": { body: complianceFile() },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    await screen.findByText("Checklist generated");
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => String(url).includes("/activity"))).toHaveLength(2));
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Milestones",
      "Parties",
      "Ready to close",
      "Partner tasks",
      "Documents & compliance",
      "Activity",
    ]);
  });

  it("checks what closing needs again after each change to milestones, tasks and documents, and after a refused milestone", async () => {
    const refusal = "Closing needs 1 partner task done: Loan approval (First Bank).";
    const answers = [
      { openMilestones: ["Appraisal"], openTasks: ["Loan approval (First Bank)"], totalTasks: 1 },
      { openMilestones: [], openTasks: ["Loan approval (First Bank)"], totalTasks: 1 },
      { openMilestones: [], openTasks: ["Loan approval (First Bank)", "Title search (Lone Star)"], totalTasks: 2 },
      { openMilestones: [], openTasks: ["Title search (Lone Star)"], totalTasks: 2 },
      { openMilestones: [], openTasks: ["Title search (Lone Star)"], totalTasks: 2, documentsApproved: true },
    ];
    let refuse = false;
    mockFetch({
      "GET /bff/views/transaction/d-1": { body: view },
      ...noActivity,
      "GET /bff/api/transactions/d-1/closing-readiness": () => ({ body: closingReadiness(answers.shift()) }),
      "GET /bff/api/transactions/d-1/partner-tasks": { body: { items: [partnerTask()] } },
      "POST /bff/api/transactions/d-1/milestones/m-inspection/complete": () =>
        refuse ? { status: 409, body: { error: { code: "conflict", message: refusal } } } : { body: sampleTransaction() },
      "POST /bff/api/transactions/d-1/partner-tasks/t-1/status": { body: partnerTask({ status: "done" }) },
      "POST /bff/api/transactions/d-1/checklist": { body: complianceFile() },
    });
    renderPage();
    expect(await screen.findByText("1 milestone still open: Appraisal")).toBeInTheDocument();
    const row = within(screen.getByRole("heading", { name: "Home inspection" }).closest("li")!);

    await userEvent.click(row.getByRole("button", { name: /mark done/i }));
    expect(await screen.findByText("All other milestones are done")).toBeInTheDocument();

    refuse = true;
    await userEvent.click(row.getByRole("button", { name: /mark done/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
    expect(await screen.findByText(/^2 partner tasks still open/)).toBeInTheDocument();

    await userEvent.click(await screen.findByRole("button", { name: "Mark done: Loan approval (First Bank)" }));
    expect(await screen.findByText("1 partner task still open: Title search (Lone Star)")).toBeInTheDocument();

    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    expect(await screen.findByText("The compliance file is approved")).toBeInTheDocument();
    expect(answers).toEqual([]);
  });

  it("reloads Activity once, 2 s after a change to a partner task", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetch = mockFetch({
        "GET /bff/views/transaction/d-1": { body: view },
        ...noActivity,
        "GET /bff/api/transactions/d-1/partner-tasks": { body: { items: [partnerTask()] } },
        "POST /bff/api/transactions/d-1/partner-tasks/t-1/status": { body: partnerTask({ status: "in_progress" }) },
      });
      renderPage();
      await userEvent.click(await screen.findByRole("button", { name: "Start: Loan approval (First Bank)" }));
      await screen.findByText("Loan approval marked in progress");
      const activityCalls = () => fetch.mock.calls.filter(([url]) => String(url).includes("/activity")).length;
      expect(activityCalls()).toBe(1);
      await vi.advanceTimersByTimeAsync(ACTIVITY_RELOAD_MS);
      await waitFor(() => expect(activityCalls()).toBe(2));
      await vi.advanceTimersByTimeAsync(ACTIVITY_RELOAD_MS * 2);
      expect(activityCalls()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a closed transaction has nothing to check and takes no new tasks, but its open tasks can be finished", async () => {
    const fetch = mockFetch({
      "GET /bff/views/transaction/d-1": { body: { ...view, transaction: sampleTransaction({ status: "closed" }) } },
      ...noActivity,
      "GET /bff/api/transactions/d-1/partner-tasks": { body: { items: [partnerTask()] } },
    });
    renderPage();
    expect(await screen.findByRole("button", { name: "Mark done: Loan approval (First Bank)" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Ready to close" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assign task" })).not.toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => String(url).includes("closing-readiness"))).toEqual([]);
  });

  it("explains conflicts from the service", async () => {
    mockFetch({
      "GET /bff/views/transaction/d-1": { body: view },
      ...noActivity,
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
    mockFetch({ "GET /bff/views/transaction/d-1": { body: view }, ...noActivity });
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

describe("TransactionPage commission section", () => {
  const COMMISSION = "GET /bff/api/transactions/d-1/commission";
  const closed = { body: { ...view, transaction: sampleTransaction({ status: "closed", offerId: "o-1" }) } };

  it("is shown on a closed transaction to a role that can read commissions", async () => {
    mockFetch({ "GET /bff/views/transaction/d-1": closed, ...noActivity, [COMMISSION]: { body: { commission: null } } });
    renderPage(finance);
    expect(await screen.findByRole("heading", { level: 2, name: "Commission" })).toBeInTheDocument();
    expect(await screen.findByText("No commission yet.")).toBeInTheDocument();
  });

  it("says a closed transaction not opened from an offer has no sale price", async () => {
    const typedIn = { body: { ...view, transaction: sampleTransaction({ status: "closed" }) } };
    mockFetch({ "GET /bff/views/transaction/d-1": typedIn, ...noActivity, [COMMISSION]: { body: { commission: null } } });
    renderPage(finance);
    expect(await screen.findByText("This transaction wasn't opened from an offer, so it has no sale price.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Plan")).not.toBeInTheDocument();
  });

  it("is hidden on an active transaction", async () => {
    mockFetch({ "GET /bff/views/transaction/d-1": { body: view }, ...noActivity });
    renderPage(finance);
    await screen.findByRole("heading", { level: 1, name: "12 Harbour St" });
    expect(screen.queryByRole("heading", { name: "Commission" })).not.toBeInTheDocument();
  });

  it("is hidden from roles without commission:read", async () => {
    mockFetch({ "GET /bff/views/transaction/d-1": closed, ...noActivity });
    renderPage(coordinator);
    await screen.findByRole("heading", { level: 1, name: "12 Harbour St" });
    expect(screen.queryByRole("heading", { name: "Commission" })).not.toBeInTheDocument();
  });
});

