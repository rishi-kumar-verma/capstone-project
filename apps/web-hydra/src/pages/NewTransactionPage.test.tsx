import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, coordinator, mockFetch, renderAt, signIn } from "../test-utils";
import { NewTransactionPage } from "./NewTransactionPage";

function renderPage(user: User = coordinator) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/transactions/new" element={<NewTransactionPage />} />
      <Route path="/transactions/:id" element={<p>transaction page</p>} />
    </Routes>,
    "/transactions/new",
  );
}

async function fillBasics({ accepted = "2027-01-04", closing = "2027-02-15" } = {}) {
  await userEvent.type(screen.getByLabelText("Property address"), "12 Harbour St");
  await userEvent.type(screen.getByLabelText("Office"), "Downtown");
  await userEvent.type(screen.getByLabelText("Offer accepted"), accepted);
  await userEvent.type(screen.getByLabelText("Closing date"), closing);
  await userEvent.type(screen.getByLabelText(/party 1 name/i), "Alex");
  await userEvent.type(screen.getByLabelText(/party 1 email/i), "alex@example.com");
  await userEvent.type(screen.getByLabelText(/party 2 name/i), "Sam");
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Create transaction" }));

describe("NewTransactionPage", () => {
  it("checks the form before sending: a closing date before the accepted date", async () => {
    const fetch = mockFetch({});
    renderPage();
    await fillBasics({ accepted: "2027-03-01", closing: "2027-02-15" });
    await submit();

    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Fix 1 problem");
    expect(summary).toHaveFocus();
    expect(screen.getByRole("link", { name: /closing date: the closing date must be after the accepted date/i })).toHaveAttribute(
      "href",
      "#f-closingDate",
    );
    const closing = screen.getByLabelText("Closing date");
    expect(closing).toHaveAttribute("aria-invalid", "true");
    expect(closing).toHaveAccessibleDescription(/must be after the accepted date/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lists every missing field", async () => {
    mockFetch({});
    renderPage();
    await submit();
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Property address: Enter the property address");
    expect(summary).toHaveTextContent("Office: Enter the office.");
    expect(summary).toHaveTextContent("Party 1 name: Enter a name.");
  });

  it("puts the server's field errors on their fields", async () => {
    mockFetch({
      "POST /bff/api/transactions": {
        status: 400,
        body: {
          error: {
            code: "validation_failed",
            message: "transaction is invalid",
            fields: [
              { field: "closingDate", message: "must be at least 14 days after acceptedDate" },
              { field: "parties.0.email", message: "is not reachable" },
            ],
          },
        },
      },
    });
    renderPage();
    await fillBasics();
    await submit();

    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Fix 2 problems");
    expect(summary).toHaveFocus();
    expect(screen.getByRole("link", { name: /party 1 email: is not reachable/i })).toHaveAttribute("href", "#f-parties-0-email");
    expect(screen.getByLabelText("Closing date")).toHaveAccessibleDescription(/must be at least 14 days after acceptedDate/);
    expect(screen.getByLabelText(/party 1 email/i)).toHaveAttribute("aria-invalid", "true");
  });

  it("creates the transaction with one idempotency key, even when retried", async () => {
    let calls = 0;
    const fetch = mockFetch({
      "POST /bff/api/transactions": () =>
        ++calls === 1
          ? { status: 504, body: { error: { code: "timeout", message: "The service took too long" } } }
          : { status: 201, body: { id: "d-77" } },
    });
    renderPage();
    await fillBasics();
    await userEvent.selectOptions(screen.getByLabelText(/party 2 role/i), "seller");
    await userEvent.click(screen.getByRole("button", { name: "Add party" }));
    await userEvent.selectOptions(screen.getByLabelText(/party 3 role/i), "lender");
    await userEvent.type(screen.getByLabelText(/party 3 name/i), "Lena");
    await userEvent.type(screen.getByLabelText(/party 3 organization/i), "First Bank");
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("The service took too long");
    await submit();

    expect(await screen.findByText("transaction page")).toBeInTheDocument();
    const [first, second] = fetch.mock.calls.map((call) => call[1]!);
    const key = new Headers(first!.headers).get("Idempotency-Key");
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Headers(second!.headers).get("Idempotency-Key")).toBe(key);
    expect(JSON.parse(String(second!.body))).toEqual({
      propertyAddress: "12 Harbour St",
      office: "Downtown",
      acceptedDate: "2027-01-04",
      closingDate: "2027-02-15",
      parties: [
        { role: "buyer", name: "Alex", email: "alex@example.com" },
        { role: "seller", name: "Sam" },
        { role: "lender", name: "Lena", organization: "First Bank" },
      ],
    });
  });

  it("pre-fills the agent as the buyer's agent", async () => {
    const fetch = mockFetch({ "POST /bff/api/transactions": { status: 201, body: { id: "d-8" } } });
    renderPage(agent);
    expect(screen.getByLabelText(/party 3 role/i)).toHaveValue("buyer_agent");
    expect(screen.getByLabelText(/party 3 name/i)).toHaveValue("Riley Agent");
    expect(screen.getByLabelText(/party 3 email/i)).toHaveValue("agent@brokerflow.example");
    await fillBasics();
    await submit();
    await screen.findByText("transaction page");
    expect(JSON.parse(String(fetch.mock.calls[0]![1]!.body)).parties[2]).toEqual({
      role: "buyer_agent",
      name: "Riley Agent",
      email: "agent@brokerflow.example",
    });
  });

  it("removes extra parties", async () => {
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Add party" }));
    expect(screen.getByLabelText(/party 3 name/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove party 3" }));
    expect(screen.queryByLabelText(/party 3 name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove party 2/i })).not.toBeInTheDocument();
  });
});
