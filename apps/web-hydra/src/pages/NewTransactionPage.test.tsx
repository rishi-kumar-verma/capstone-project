import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { mockFetch, renderAt } from "../test-utils";
import { NewTransactionPage } from "./NewTransactionPage";

function renderPage() {
  return renderAt(
    <Routes>
      <Route path="/transactions/new" element={<NewTransactionPage />} />
      <Route path="/transactions/:id" element={<p>transaction page</p>} />
    </Routes>,
    "/transactions/new",
  );
}

async function fillBasics() {
  await userEvent.type(screen.getByLabelText("Property address"), "12 Harbour St");
  await userEvent.type(screen.getByLabelText("Office"), "Downtown");
  await userEvent.type(screen.getByLabelText("Offer accepted"), "2027-01-04");
  await userEvent.type(screen.getByLabelText("Closing date"), "2027-02-15");
  await userEvent.type(screen.getByLabelText(/party 1 name/i), "Alex");
  await userEvent.type(screen.getByLabelText(/party 1 email/i), "alex-at-example");
  await userEvent.type(screen.getByLabelText(/party 2 name/i), "Sam");
}

describe("NewTransactionPage", () => {
  it("shows field errors from the API next to the fields", async () => {
    mockFetch({
      "POST /bff/api/transactions": {
        status: 400,
        body: {
          error: {
            code: "validation_failed",
            message: "transaction is invalid",
            fields: [
              { field: "closingDate", message: "must be at least 14 days after acceptedDate" },
              { field: "parties[0].email", message: "must be a valid email address" },
            ],
          },
        },
      },
    });
    renderPage();
    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "Create transaction" }));

    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Fix 2 problems");
    expect(summary).toHaveFocus();
    expect(screen.getByLabelText("Closing date")).toHaveAccessibleDescription(
      /must be at least 14 days after acceptedDate/,
    );
    expect(screen.getByLabelText(/party 1 email/i)).toHaveAttribute("aria-invalid", "true");
  });

  it("creates the transaction with an idempotency key and opens it", async () => {
    const fetch = mockFetch({ "POST /bff/api/transactions": { status: 201, body: { id: "d-77" } } });
    renderPage();
    await fillBasics();
    await userEvent.selectOptions(screen.getByLabelText(/party 2 role/i), "seller");
    await userEvent.click(screen.getByRole("button", { name: "Add party" }));
    await userEvent.selectOptions(screen.getByLabelText(/party 3 role/i), "lender");
    await userEvent.type(screen.getByLabelText(/party 3 name/i), "Lena");
    await userEvent.type(screen.getByLabelText(/party 3 organization/i), "First Bank");
    await userEvent.click(screen.getByRole("button", { name: "Create transaction" }));

    expect(await screen.findByText("transaction page")).toBeInTheDocument();
    const init = fetch.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get("Idempotency-Key")).toMatch(/[0-9a-f-]{36}/);
    expect(JSON.parse(String(init.body))).toMatchObject({
      propertyAddress: "12 Harbour St",
      parties: [
        { role: "buyer", name: "Alex", email: "alex-at-example" },
        { role: "seller", name: "Sam" },
        { role: "lender", name: "Lena", organization: "First Bank" },
      ],
    });
  });

  it("removes extra parties and reports non-field errors", async () => {
    mockFetch({ "POST /bff/api/transactions": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    await fillBasics();
    await userEvent.click(screen.getByRole("button", { name: "Add party" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove party 3" }));
    expect(screen.queryByLabelText(/party 3 name/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A backing service is unavailable");
  });
});
