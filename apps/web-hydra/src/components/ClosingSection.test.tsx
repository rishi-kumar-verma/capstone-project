import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ClosingReadiness } from "../api";
import { closingReadiness, mockFetch, type MockResponse } from "../test-utils";
import { ClosingSection } from "./ClosingSection";

const READINESS = "GET /bff/api/transactions/d-1/closing-readiness";
const READY = "Everything is done. Mark the Closing milestone done to close the sale.";
const ready = closingReadiness({ ready: true, openMilestones: [], documentsApproved: true });
const down: MockResponse = { status: 503, body: { error: { code: "service_unavailable", message: "x" } } };

const section = () => within(screen.getByRole("region", { name: "Ready to close" }));
const lines = async () => (await section().findAllByRole("listitem")).map((li) => li.textContent);

describe("ClosingSection", () => {
  it.each<[string, Partial<ClosingReadiness>, string[]]>([
    [
      "two milestones and a task",
      { openMilestones: ["Appraisal", "Financing approval"], openTasks: ["Loan approval (First Bank)"], totalTasks: 3 },
      [
        "2 milestones still open: Appraisal, Financing approval",
        "The compliance file is not approved yet",
        "1 partner task still open: Loan approval (First Bank)",
      ],
    ],
    [
      "a milestone and two tasks",
      { openMilestones: ["Appraisal"], openTasks: ["Loan approval (First Bank)", "Title search (Lone Star)"], totalTasks: 2 },
      [
        "1 milestone still open: Appraisal",
        "The compliance file is not approved yet",
        "2 partner tasks still open: Loan approval (First Bank), Title search (Lone Star)",
      ],
    ],
    [
      "a milestone on a transaction without tasks",
      { openMilestones: ["Appraisal"], documentsApproved: true },
      ["1 milestone still open: Appraisal", "The compliance file is approved", "No partner tasks"],
    ],
  ])("lists what is open: %s", async (_name, over, expected) => {
    mockFetch({ [READINESS]: { body: closingReadiness(over) } });
    render(<ClosingSection transactionId="d-1" reloadKey={0} />);
    expect(await lines()).toEqual(expected);
    // An icon next to the words, so that colour is not what tells open from done.
    for (const item of section().getAllByRole("listitem")) expect(item.querySelector("svg")).toBeInTheDocument();
    expect(screen.queryByText(READY)).not.toBeInTheDocument();
  });

  it("says what to do once everything is done", async () => {
    mockFetch({ [READINESS]: { body: { ...ready, totalTasks: 2 } } });
    render(<ClosingSection transactionId="d-1" reloadKey={0} />);
    expect(await lines()).toEqual(["All other milestones are done", "The compliance file is approved", "All partner tasks are done"]);
    expect(screen.getByText(READY)).toBeInTheDocument();
  });

  it("says so while it checks", async () => {
    let answer!: (response: MockResponse) => void;
    mockFetch({ [READINESS]: () => new Promise((resolve) => (answer = resolve)) });
    render(<ClosingSection transactionId="d-1" reloadKey={0} />);
    expect(screen.getByText("Checking…")).toBeInTheDocument();
    answer({ body: ready });
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(screen.queryByText("Checking…")).not.toBeInTheDocument();
  });

  it("offers Retry when it can't check, and keeps the focus in the section", async () => {
    let answer = down;
    mockFetch({ [READINESS]: () => answer });
    render(<ClosingSection transactionId="d-1" reloadKey={0} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't check right now.");
    answer = { body: ready };
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(READY)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ready to close" })).toHaveFocus();
  });

  it("shows no outdated list when checking again fails", async () => {
    const answers = [{ body: closingReadiness() }, down];
    mockFetch({ [READINESS]: () => answers.shift()! });
    const { rerender } = render(<ClosingSection transactionId="d-1" reloadKey={0} />);
    await lines();
    rerender(<ClosingSection transactionId="d-1" reloadKey={1} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't check right now.");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("never lets an older answer replace a newer one", async () => {
    const answers: ((response: MockResponse) => void)[] = [];
    mockFetch({ [READINESS]: () => new Promise((resolve) => answers.push(resolve)) });
    const { rerender } = render(<ClosingSection transactionId="d-1" reloadKey={0} />);
    rerender(<ClosingSection transactionId="d-1" reloadKey={1} />);
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!({ body: ready });
    expect(await screen.findByText(READY)).toBeInTheDocument();
    answers[0]!({ body: closingReadiness() });
    // Long enough for the older answer to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText(READY)).toBeInTheDocument();
    expect(await lines()).toContain("All other milestones are done");
  });
});
