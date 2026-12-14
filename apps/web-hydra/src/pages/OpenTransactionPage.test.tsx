import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { coordinator, mockFetch, renderAt, sampleListing, sampleOffer, sampleTransaction, signIn } from "../test-utils";
import { OpenTransactionPage } from "./OpenTransactionPage";

const accepted = {
  offer: sampleOffer({ status: "accepted", decidedAt: "2027-01-05T15:00:00Z" }),
  listing: sampleListing({ status: "under_contract" }),
};

function renderPage() {
  signIn(coordinator);
  return renderAt(
    <Routes>
      <Route path="/offers/:id/open" element={<OpenTransactionPage />} />
      <Route path="/transactions/:id" element={<p>transaction page</p>} />
    </Routes>,
    "/offers/o-1/open",
  );
}

describe("OpenTransactionPage", () => {
  it("shows the offer's facts and opens the transaction with a closing date", async () => {
    let sent: unknown;
    let key: string | null = null;
    mockFetch({
      "GET /bff/api/offers/o-1": { body: accepted },
      "POST /bff/api/transactions/from-offer": ({ body, headers }) => {
        sent = JSON.parse(String(body));
        key = new Headers(headers).get("Idempotency-Key");
        return { status: 201, body: sampleTransaction({ id: "t-9" }) };
      },
    });
    renderPage();
    expect(await screen.findByText("12 Harbour St, Austin, TX 78701")).toBeInTheDocument();
    expect(screen.getByText("Downtown")).toBeInTheDocument();
    expect(screen.getByText("Jan 5, 2027")).toBeInTheDocument();
    expect(screen.getByText("Alex Buyer · alex@example.com")).toBeInTheDocument();
    expect(screen.getByText("Sam Seller · sam@example.com")).toBeInTheDocument();
    expect(screen.getByText("Riley Agent · agent@brokerflow.example")).toBeInTheDocument();
    expect(screen.getByLabelText("Closing date")).toHaveAccessibleDescription("At least 14 days after acceptance: Jan 19, 2027 or later.");

    await userEvent.type(screen.getByLabelText("Closing date"), "2027-02-15");
    await userEvent.click(screen.getByRole("button", { name: "Open transaction" }));
    expect(await screen.findByText("transaction page")).toBeInTheDocument();
    expect(sent).toEqual({ offerId: "o-1", closingDate: "2027-02-15" });
    expect(key).toBeTruthy();
  });

  it("refuses a closing date sooner than 14 days before sending", async () => {
    const fetch = mockFetch({ "GET /bff/api/offers/o-1": { body: accepted } });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Closing date"), "2027-01-10");
    await userEvent.click(screen.getByRole("button", { name: "Open transaction" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Closing date: Choose a date on or after Jan 19, 2027.");
    expect(fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("shows a service that could not be reached", async () => {
    mockFetch({
      "GET /bff/api/offers/o-1": { body: accepted },
      "POST /bff/api/transactions/from-offer": { status: 503, body: { error: { code: "service_unavailable", message: "Can't reach property-go right now. Try again." } } },
    });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Closing date"), "2027-02-15");
    await userEvent.click(screen.getByRole("button", { name: "Open transaction" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach property-go right now. Try again.");
  });

  it("says when the offer cannot be found", async () => {
    mockFetch({ "GET /bff/api/offers/o-1": { status: 404, body: { error: { code: "not_found", message: "offer not found" } } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Offer not found" })).toBeInTheDocument();
  });
});
