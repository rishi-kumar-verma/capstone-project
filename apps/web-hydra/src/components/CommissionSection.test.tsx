import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Commission, User } from "../api";
import { agent, broker, commissionPlan, coordinator, finance, mockFetch, renderAt, sampleCommission, signIn, type MockResponse } from "../test-utils";
import { CommissionSection } from "./CommissionSection";

const GET = "GET /bff/api/transactions/d-1/commission";
const CALCULATE = "POST /bff/api/transactions/d-1/commission";
const PLANS = "GET /bff/api/commission-plans";
const base = "/bff/api/transactions/d-1/commission";

const view = (commission: Commission | null): MockResponse => ({ body: { commission } });
const failure = (status: number, code: string, message: string): MockResponse => ({ status, body: { error: { code, message } } });
const plans = { body: { items: [commissionPlan(), commissionPlan({ id: "plan-senior", name: "Senior 80/20", agentSplitBps: 8000, brokerageFee: 295 })] } };

function renderSection(user: User = finance, onChanged = () => undefined, hasOffer = true) {
  signIn(user);
  return renderAt(<CommissionSection transactionId="d-1" hasOffer={hasOffer} onChanged={onChanged} />);
}

const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);
const waitForSection = () => screen.findByRole("heading", { name: "Commission" });

describe("CommissionSection with no commission", () => {
  it("offers finance the calculate form with the plans and a rate of 3", async () => {
    mockFetch({ [GET]: view(null), [PLANS]: plans });
    renderSection();
    expect(await screen.findByText("No commission yet.")).toBeInTheDocument();
    const select = await screen.findByLabelText("Plan");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Choose a plan",
      "Standard 70/30 - agent 70%, fee $395, referral 25%",
      "Senior 80/20 - agent 80%, fee $295, referral 25%",
    ]);
    expect(screen.getByLabelText("Rate (%)")).toHaveValue("3");
    expect(screen.getByLabelText("Referred by (optional)")).toHaveValue("");
    expect(buttons()).toEqual(["Calculate"]);
  });

  it("shows a managing broker and an agent only the words", async () => {
    mockFetch({ [GET]: view(null), [PLANS]: plans });
    renderSection(broker);
    expect(await screen.findByText("No commission yet.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Plan")).not.toBeInTheDocument();
    expect(buttons()).toEqual([]);
  });

  it("calculates with a rate in basis points and an Idempotency-Key, then shows the dollars", async () => {
    const fetch = mockFetch({
      [GET]: view(null),
      [PLANS]: plans,
      [CALCULATE]: { status: 201, body: sampleCommission() },
    });
    const onChanged = vi.fn();
    renderSection(finance, onChanged);
    await screen.findByLabelText("Plan");
    await userEvent.selectOptions(screen.getByLabelText("Plan"), "plan-standard");
    await userEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("$15,000.00")).toBeInTheDocument();
    expect(screen.getByText("$10,105.00")).toBeInTheDocument();
    const call = fetch.mock.calls.find(([url, init]) => url === base && init?.method === "POST")!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ planId: "plan-standard", rateBps: 300 });
    expect((call[1]!.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByText("Draft")).toBeInTheDocument();
  });

  it("sends the referral payee and a typed rate", async () => {
    const fetch = mockFetch({ [GET]: view(null), [PLANS]: plans, [CALCULATE]: { status: 201, body: sampleCommission() } });
    renderSection();
    await screen.findByLabelText("Plan");
    await userEvent.selectOptions(screen.getByLabelText("Plan"), "plan-senior");
    await userEvent.clear(screen.getByLabelText("Rate (%)"));
    await userEvent.type(screen.getByLabelText("Rate (%)"), "2.5");
    await userEvent.type(screen.getByLabelText("Referred by (optional)"), "Pat Referrer");
    await userEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await screen.findByText("$15,000.00");
    const call = fetch.mock.calls.find(([url, init]) => url === base && init?.method === "POST")!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ planId: "plan-senior", rateBps: 250, referralPayee: "Pat Referrer" });
  });

  it("chooses no plan for finance and refuses a submit without one", async () => {
    const fetch = mockFetch({ [GET]: view(null), [PLANS]: plans });
    renderSection();
    const select = await screen.findByLabelText("Plan");
    expect(select).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("Choose a commission plan.")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("shows a plan fee with its cents only when it has them", async () => {
    mockFetch({ [GET]: view(null), [PLANS]: { body: { items: [commissionPlan({ brokerageFee: 395.5 })] } } });
    renderSection();
    const select = await screen.findByLabelText("Plan");
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Choose a plan",
      "Standard 70/30 - agent 70%, fee $395.50, referral 25%",
    ]);
  });

  it("says a sale not opened from an offer has no sale price, and offers no form", async () => {
    mockFetch({ [GET]: view(null), [PLANS]: plans });
    renderSection(finance, () => undefined, false);
    expect(await screen.findByText("This transaction wasn't opened from an offer, so it has no sale price.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Plan")).not.toBeInTheDocument();
    expect(buttons()).toEqual([]);
  });

  it("shows an error that is not about a field once", async () => {
    mockFetch({
      [GET]: view(null),
      [PLANS]: plans,
      [CALCULATE]: failure(409, "conflict", "A commission is already waiting for approval."),
    });
    renderSection();
    await screen.findByLabelText("Plan");
    await userEvent.selectOptions(screen.getByLabelText("Plan"), "plan-standard");
    await userEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await screen.findAllByText("A commission is already waiting for approval.");
    expect(screen.getAllByText("A commission is already waiting for approval.")).toHaveLength(1);
  });

  it("refuses a rate that is not a number", async () => {
    const fetch = mockFetch({ [GET]: view(null), [PLANS]: plans });
    renderSection();
    await screen.findByLabelText("Plan");
    await userEvent.clear(screen.getByLabelText("Rate (%)"));
    await userEvent.type(screen.getByLabelText("Rate (%)"), "abc");
    await userEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(await screen.findByText("Enter a rate from 0.01% to 10%.")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });
});

describe("CommissionSection with a commission", () => {
  it("shows the breakdown, who prepared it and its status", async () => {
    mockFetch({ [GET]: view(sampleCommission({ status: "approved", decidedBy: "u-broker", decidedAt: "2027-02-21T10:00:00.000Z" })) });
    renderSection(agent);
    await waitForSection();
    expect(await screen.findByText("Approved")).toBeInTheDocument();
    expect(screen.getByText("Standard 70/30")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: /breakdown/i });
    const text = table.textContent;
    for (const expected of ["$500,000.00", "3%", "$15,000.00", "70%", "$395.00", "$10,105.00", "$4,895.00"]) expect(text).toContain(expected);
    expect(screen.getByText(/Prepared by Avery Finance/)).toBeInTheDocument();
    expect(screen.getByText(/Decided by Taylor Broker/)).toBeInTheDocument();
  });

  it.each([
    ["draft", finance, ["Recalculate", "Submit for approval"]],
    ["draft", broker, []],
    ["draft", agent, []],
    ["submitted", broker, ["Approve", "Reject"]],
    ["submitted", finance, []],
    ["rejected", finance, ["Calculate"]],
    ["rejected", broker, []],
    ["approved", finance, ["Generate payouts"]],
    ["approved", agent, []],
    ["paid", finance, []],
  ] as const)("a %s commission shows %s exactly %j", async (status, user, expected) => {
    mockFetch({ [GET]: view(sampleCommission({ status, rejectionReason: status === "rejected" ? "Rate is wrong" : undefined })) });
    renderSection(user);
    await screen.findByText(/Prepared by/);
    expect(buttons()).toEqual(expected);
  });

  it("shows the rejection reason", async () => {
    mockFetch({ [GET]: view(sampleCommission({ status: "rejected", rejectionReason: "Rate is wrong", decidedBy: "u-broker" })) });
    renderSection();
    expect(await screen.findByText(/Rate is wrong/)).toBeInTheDocument();
  });

  it("recalculating opens the form and posts again", async () => {
    const fetch = mockFetch({
      [GET]: view(sampleCommission()),
      [PLANS]: plans,
      [CALCULATE]: { status: 201, body: sampleCommission({ id: "c-2" }) },
    });
    renderSection();
    await userEvent.click(await screen.findByRole("button", { name: "Recalculate" }));
    await userEvent.selectOptions(await screen.findByLabelText("Plan"), "plan-standard");
    await userEvent.click(await screen.findByRole("button", { name: "Calculate" }));
    await waitFor(() => expect(fetch.mock.calls.some(([url, init]) => url === base && init?.method === "POST")).toBe(true));
  });

  it("submits for approval and shows the new status", async () => {
    const fetch = mockFetch({
      [GET]: view(sampleCommission()),
      [`POST ${base}/submit`]: { body: sampleCommission({ status: "submitted" }) },
    });
    const onChanged = vi.fn();
    renderSection(finance, onChanged);
    await userEvent.click(await screen.findByRole("button", { name: "Submit for approval" }));
    expect(await screen.findByText("Waiting for approval")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`${base}/submit`, expect.objectContaining({ method: "POST" }));
    expect(onChanged).toHaveBeenCalled();
  });

  it("approves", async () => {
    mockFetch({
      [GET]: view(sampleCommission({ status: "submitted" })),
      [`POST ${base}/approve`]: { body: sampleCommission({ status: "approved" }) },
    });
    renderSection(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Approved")).toBeInTheDocument();
  });

  it("rejecting needs a reason, then sends it", async () => {
    const fetch = mockFetch({
      [GET]: view(sampleCommission({ status: "submitted" })),
      [`POST ${base}/reject`]: { body: sampleCommission({ status: "rejected", rejectionReason: "Rate is wrong" }) },
    });
    renderSection(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Reject" }));
    await userEvent.click(screen.getByRole("button", { name: "Reject commission" }));
    expect(screen.getByText("Give a reason.")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => url === `${base}/reject`)).toBe(false);
    await userEvent.type(screen.getByLabelText("Reason"), "Rate is wrong");
    await userEvent.click(screen.getByRole("button", { name: "Reject commission" }));
    expect(await screen.findByText(/Rate is wrong/)).toBeInTheDocument();
    const call = fetch.mock.calls.find(([url]) => url === `${base}/reject`)!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ reason: "Rate is wrong" });
  });

  it("shows the server's words on a 409 and loads again", async () => {
    let reads = 0;
    mockFetch({
      [GET]: () => view(++reads === 1 ? sampleCommission({ status: "submitted" }) : sampleCommission({ status: "approved" })),
      [`POST ${base}/approve`]: failure(409, "conflict", "You prepared this commission, so someone else must approve or reject it."),
    });
    renderSection(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("You prepared this commission, so someone else must approve or reject it.")).toBeInTheDocument();
    expect(reads).toBe(2);
    expect(await screen.findByText("Approved")).toBeInTheDocument();
  });

  it("generates payouts and shows Mark paid only for generated ones", async () => {
    const payouts = [
      { id: "p-1", payeeType: "agent", payee: "Riley Agent", amount: 10105, status: "generated", generatedAt: "2027-02-22T10:00:00.000Z" },
      { id: "p-2", payeeType: "referral", payee: "Pat Referrer", amount: 500, status: "paid", generatedAt: "2027-02-22T10:00:00.000Z", paidAt: "2027-02-23T10:00:00.000Z", paidBy: "u-finance" },
    ] as const;
    mockFetch({
      [GET]: view(sampleCommission({ status: "approved" })),
      [`POST ${base}/payouts`]: { body: sampleCommission({ status: "payouts_generated", payouts: [...payouts] }) },
    });
    renderSection();
    await userEvent.click(await screen.findByRole("button", { name: "Generate payouts" }));
    const table = await screen.findByRole("table", { name: /payouts/i });
    expect(within(table).getAllByRole("button").map((b) => b.textContent)).toEqual(["Mark paid"]);
    expect(within(table).getByText("$10,105.00")).toBeInTheDocument();
    expect(within(table).getByText("Referral")).toBeInTheDocument();
  });

  it("marks a payout paid", async () => {
    const generated = { id: "p-1", payeeType: "agent", payee: "Riley Agent", amount: 10105, status: "generated", generatedAt: "2027-02-22T10:00:00.000Z" } as const;
    const fetch = mockFetch({
      [GET]: view(sampleCommission({ status: "payouts_generated", payouts: [generated] })),
      [`POST ${base}/payouts/p-1/paid`]: { body: sampleCommission({ status: "paid", payouts: [{ ...generated, status: "paid", paidAt: "2027-02-23T10:00:00.000Z" }] }) },
    });
    renderSection();
    await userEvent.click(await screen.findByRole("button", { name: "Mark paid" }));
    expect(await screen.findAllByText("Paid")).toHaveLength(2);
    expect(fetch).toHaveBeenCalledWith(`${base}/payouts/p-1/paid`, expect.objectContaining({ method: "POST" }));
    expect(screen.queryByRole("button", { name: "Mark paid" })).not.toBeInTheDocument();
  });

  it("a payee's Mark paid is hidden from a managing broker", async () => {
    const generated = { id: "p-1", payeeType: "agent", payee: "Riley Agent", amount: 10105, status: "generated", generatedAt: "2027-02-22T10:00:00.000Z" } as const;
    mockFetch({ [GET]: view(sampleCommission({ status: "payouts_generated", payouts: [generated] })) });
    renderSection(broker);
    await screen.findByRole("table", { name: /payouts/i });
    expect(buttons()).toEqual([]);
  });
});

describe("CommissionSection errors", () => {
  it("says it is unavailable and retries", async () => {
    let reads = 0;
    mockFetch({ [GET]: () => (++reads === 1 ? failure(503, "unavailable", "Down") : view(null)), [PLANS]: plans });
    renderSection(coordinator);
    expect(await screen.findByText("The commission isn't available right now.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No commission yet.")).toBeInTheDocument();
  });
});
