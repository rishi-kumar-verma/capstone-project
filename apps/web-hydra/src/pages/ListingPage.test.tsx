import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, coordinator, mockFetch, renderAt, sampleListing, sampleOffer, signIn } from "../test-utils";
import { ListingPage } from "./ListingPage";

function renderPage(user: User = agent) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/listings/:id" element={<ListingPage />} />
    </Routes>,
    "/listings/l-1",
  );
}

const offers = () => screen.getByRole("region", { name: "Offers" });
const active = sampleListing({ status: "active", publishedAt: "2027-01-05T10:00:00Z" });
const twoOffers = sampleListing({
  status: "active",
  offerCount: 2,
  offers: [sampleOffer({ id: "o-2", buyer: { name: "Blake Buyer" }, amount: 505000 }), sampleOffer()],
});

describe("ListingPage", () => {
  it("shows the property, price, seller, agent and office", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { body: sampleListing() } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "12 Harbour St, Austin, TX 78701" })).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeInTheDocument();
    expect(screen.getByText("$512,000")).toBeInTheDocument();
    expect(screen.getByText("Single family · 3 bedrooms · 2.5 bathrooms")).toBeInTheDocument();
    expect(screen.getByText("Sam Seller")).toBeInTheDocument();
    expect(screen.getByText("Riley Agent · Downtown")).toBeInTheDocument();
    expect(within(offers()).getByText("Offers can be recorded once the listing is published.")).toBeInTheDocument();
  });

  it("publishes a draft", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { body: sampleListing() }, "POST /bff/api/listings/l-1/publish": { body: active } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
    expect(within(offers()).getByRole("button", { name: "Record offer" })).toBeInTheDocument();
  });

  it("shows why publishing was refused, and changes nothing", async () => {
    mockFetch({
      "GET /bff/api/listings/l-1": { body: sampleListing() },
      "POST /bff/api/listings/l-1/publish": { status: 409, body: { error: { code: "conflict", message: "Riley Agent's license is not verified." } } },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't publish: Riley Agent's license is not verified.");
    expect(screen.getByText("Draft")).toBeInTheDocument();
  });

  it("records an offer in dollars", async () => {
    let sent: unknown;
    mockFetch({
      "GET /bff/api/listings/l-1": { body: active },
      "POST /bff/api/listings/l-1/offers": ({ body }) => {
        sent = JSON.parse(String(body));
        return { body: sampleListing({ status: "active", offerCount: 1, offers: [sampleOffer()] }) };
      },
    });
    renderPage();
    await userEvent.type(await screen.findByLabelText("Buyer name"), "Alex Buyer");
    await userEvent.type(screen.getByLabelText("Amount (USD)"), "500000");
    await userEvent.click(screen.getByRole("button", { name: "Record offer" }));
    const row = await within(offers()).findByRole("listitem");
    expect(row).toHaveTextContent("Alex Buyer");
    expect(row).toHaveTextContent("$500,000");
    expect(within(row).getByText("Received")).toBeInTheDocument();
    expect(sent).toEqual({ buyerName: "Alex Buyer", amount: 500000 });
    expect(screen.getByLabelText("Buyer name")).toHaveValue("");
  });

  it("accepting one offer puts the listing under contract and says what comes next", async () => {
    const accepted = sampleListing({
      status: "under_contract",
      offerCount: 2,
      offers: [
        sampleOffer({ id: "o-2", buyer: { name: "Blake Buyer" }, amount: 505000, status: "rejected", decisionReason: "Another offer was accepted" }),
        sampleOffer({ status: "accepted", decidedAt: "2027-01-06T10:00:00Z" }),
      ],
    });
    mockFetch({ "GET /bff/api/listings/l-1": { body: twoOffers }, "POST /bff/api/offers/o-1/accept": { body: accepted } });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Accept Alex Buyer's offer" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Offer accepted. The listing is under contract; a coordinator can now open the transaction.",
    );
    expect(screen.getByText("Under contract")).toBeInTheDocument();
    expect(within(offers()).getByText("Accepted")).toBeInTheDocument();
    expect(within(offers()).getByText("Reason: Another offer was accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Accept/ })).not.toBeInTheDocument();
  });

  it("a sold listing offers no actions", async () => {
    mockFetch({
      "GET /bff/api/listings/l-1": {
        body: sampleListing({ status: "sold", offerCount: 1, offers: [sampleOffer({ status: "accepted", decidedAt: "2027-01-06T10:00:00Z" })] }),
      },
    });
    renderPage();
    expect(await screen.findByText("Sold")).toBeInTheDocument();
    expect(within(offers()).getByText("Accepted")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("rejects an offer with an optional reason", async () => {
    const requests: string[] = [];
    mockFetch({
      "GET /bff/api/listings/l-1": { body: twoOffers },
      "POST /bff/api/offers/o-2/reject": ({ body }) => {
        requests.push(String(body));
        return { body: sampleListing({ ...twoOffers, offers: [sampleOffer({ id: "o-2", buyer: { name: "Blake Buyer" }, status: "rejected", decisionReason: "Rejected" }), sampleOffer()] }) };
      },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Reject Blake Buyer's offer" }));
    expect(screen.getByLabelText("Reason (optional)")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Reject offer" }));
    expect(await within(offers()).findByText("Rejected")).toBeInTheDocument();
    expect(requests).toEqual(["{}"]);
    expect(screen.getByRole("button", { name: "Accept Alex Buyer's offer" })).toBeInTheDocument();
  });

  it("coordinators read the listing without changing it", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { body: twoOffers } });
    renderPage(coordinator);
    await screen.findByRole("heading", { name: "12 Harbour St, Austin, TX 78701" });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says when the listing does not exist", async () => {
    mockFetch({ "GET /bff/api/listings/l-1": { status: 404, body: { error: { code: "not_found", message: "listing not found" } } } });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Listing not found" })).toBeInTheDocument();
  });
});
