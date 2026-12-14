import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockFetch, renderAt, sampleListing, sampleOffer } from "../test-utils";
import { ReadyToOpen } from "./ReadyToOpen";

const item = (id: string, address: string) => ({
  offer: sampleOffer({ id, status: "accepted", decidedAt: "2027-01-05T15:00:00Z" }),
  listing: sampleListing({ status: "under_contract", property: { ...sampleListing().property, address } }),
});

describe("ReadyToOpen", () => {
  it("lists accepted offers without a transaction, each with Open transaction", async () => {
    mockFetch({ "GET /bff/api/offers/ready-to-open": { body: { items: [item("o-1", "12 Harbour St"), item("o-2", "3 Pine Rd")] } } });
    renderAt(<ReadyToOpen />);
    expect(await screen.findByRole("heading", { name: "Ready to open" })).toBeInTheDocument();
    expect(screen.getByText("12 Harbour St, Austin, TX 78701")).toBeInTheDocument();
    expect(screen.getAllByText("Alex Buyer · $500,000 · accepted Jan 5, 2027")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Open transaction for 3 Pine Rd, Austin, TX 78701" })).toHaveAttribute("href", "/offers/o-2/open");
  });

  it("shows nothing when there is nothing to open", async () => {
    const fetch = mockFetch({});
    const { container } = renderAt(<ReadyToOpen />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("says when it is not available, and retries", async () => {
    let fail = true;
    mockFetch({
      "GET /bff/api/offers/ready-to-open": () =>
        fail ? { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } : { body: { items: [item("o-1", "12 Harbour St")] } },
    });
    renderAt(<ReadyToOpen />);
    expect(await screen.findByText("Ready to open isn't available right now.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("12 Harbour St, Austin, TX 78701")).toBeInTheDocument();
  });
});

