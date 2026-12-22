import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { broker, commissionPlan, finance, mockFetch, renderAt, signIn } from "../test-utils";
import { CommissionPlansPage } from "./CommissionPlansPage";

const LIST = "GET /bff/api/commission-plans";
const CREATE = "POST /bff/api/commission-plans";
const seeded = { body: { items: [commissionPlan(), commissionPlan({ id: "plan-senior", name: "Senior 80/20", agentSplitBps: 8000, brokerageFee: 295 })] } };

function renderPage(user: User = broker) {
  signIn(user);
  return renderAt(<CommissionPlansPage />);
}

describe("CommissionPlansPage", () => {
  it("lists the plans", async () => {
    mockFetch({ [LIST]: seeded });
    renderPage();
    const row = (await screen.findByText("Standard 70/30")).closest("tr")!;
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Plan", "Agent split", "Brokerage fee", "Referral fee"]);
    expect(within(row).getAllByRole("cell").map((c) => c.textContent)).toEqual(["Standard 70/30", "70%", "$395", "25%"]);
    expect(screen.getByText("Senior 80/20")).toBeInTheDocument();
  });

  it("shows the Add plan form to the managing broker only", async () => {
    mockFetch({ [LIST]: seeded });
    renderPage(finance);
    await screen.findByText("Standard 70/30");
    expect(screen.queryByRole("button", { name: "Add plan" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Plan name")).not.toBeInTheDocument();
  });

  it("sends percentages as basis points and the fee in dollars, then reloads", async () => {
    let created = false;
    const fetch = mockFetch({
      [LIST]: () => ({ body: { items: [commissionPlan(), ...(created ? [commissionPlan({ id: "p-3", name: "Team 75/25", agentSplitBps: 7500, brokerageFee: 350, referralBps: 2000 })] : [])] } }),
      [CREATE]: () => {
        created = true;
        return { status: 201, body: commissionPlan({ id: "p-3", name: "Team 75/25" }) };
      },
    });
    renderPage();
    await screen.findByText("Standard 70/30");
    await userEvent.type(screen.getByLabelText("Plan name"), "Team 75/25");
    await userEvent.type(screen.getByLabelText("Agent split (%)"), "75");
    await userEvent.type(screen.getByLabelText("Brokerage fee ($)"), "350");
    await userEvent.type(screen.getByLabelText("Referral fee (%)"), "20");
    await userEvent.click(screen.getByRole("button", { name: "Add plan" }));
    expect(await screen.findByText("Team 75/25", { selector: "td" })).toBeInTheDocument();
    const call = fetch.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ name: "Team 75/25", agentSplitBps: 7500, brokerageFee: 350, referralBps: 2000 });
    expect((call[1]!.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();
    expect(screen.getByLabelText("Plan name")).toHaveValue("");
  });

  it("shows the server's field errors", async () => {
    mockFetch({
      [LIST]: seeded,
      [CREATE]: { status: 400, body: { error: { code: "validation_failed", message: "Check the plan.", fields: [{ field: "name", message: "That plan name is taken." }] } } },
    });
    renderPage();
    await screen.findByText("Standard 70/30");
    await userEvent.type(screen.getByLabelText("Plan name"), "Standard 70/30");
    await userEvent.type(screen.getByLabelText("Agent split (%)"), "70");
    await userEvent.type(screen.getByLabelText("Brokerage fee ($)"), "395");
    await userEvent.type(screen.getByLabelText("Referral fee (%)"), "25");
    await userEvent.click(screen.getByRole("button", { name: "Add plan" }));
    expect(await screen.findByText("That plan name is taken.")).toBeInTheDocument();
  });

  it("refuses an empty form with the contract's words", async () => {
    mockFetch({ [LIST]: seeded });
    renderPage();
    await screen.findByText("Standard 70/30");
    await userEvent.click(screen.getByRole("button", { name: "Add plan" }));
    expect(await screen.findByText("Enter a plan name of 80 characters or fewer.")).toBeInTheDocument();
    expect(screen.getByText("Enter an agent split from 0% to 100%.")).toBeInTheDocument();
  });
});
