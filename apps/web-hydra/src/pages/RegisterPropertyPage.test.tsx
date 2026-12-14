import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { agent, mockFetch, officeManager, renderAt, sampleAgent, sampleListing, signIn } from "../test-utils";
import { RegisterPropertyPage } from "./RegisterPropertyPage";

function renderPage(user: User) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/listings/new" element={<RegisterPropertyPage />} />
      <Route path="/listings/:id" element={<p>listing page</p>} />
    </Routes>,
    "/listings/new",
  );
}

async function fillProperty() {
  await userEvent.type(screen.getByLabelText("Street address"), "12 Harbour St");
  await userEvent.type(screen.getByLabelText("City"), "Austin");
  await userEvent.type(screen.getByLabelText("State"), "TX");
  await userEvent.type(screen.getByLabelText("ZIP code"), "78701");
  await userEvent.selectOptions(screen.getByLabelText("Property type"), "single_family");
  await userEvent.type(screen.getByLabelText("Bedrooms"), "3");
  await userEvent.type(screen.getByLabelText("Bathrooms"), "2.5");
  await userEvent.type(screen.getByLabelText("Seller name"), "Sam Seller");
  await userEvent.type(screen.getByLabelText("Asking price (USD)"), "512000");
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Save draft" }));

describe("RegisterPropertyPage", () => {
  it("an agent registers as themselves; the draft opens", async () => {
    let sent: unknown;
    mockFetch({
      "GET /bff/api/agents/me": { body: sampleAgent() },
      "POST /bff/api/listings": ({ body }) => {
        sent = JSON.parse(String(body));
        return { status: 201, body: sampleListing() };
      },
    });
    renderPage(agent);
    expect(await screen.findByText("Riley Agent (agent@brokerflow.example)")).toBeInTheDocument();
    expect(screen.queryByLabelText("Listing agent")).not.toBeInTheDocument();
    await fillProperty();
    await submit();
    expect(await screen.findByText("listing page")).toBeInTheDocument();
    expect(sent).toEqual({
      address: "12 Harbour St",
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      type: "single_family",
      bedrooms: 3,
      bathrooms: 2.5,
      sellerName: "Sam Seller",
      listPrice: 512000,
      agentEmail: "agent@brokerflow.example",
    });
  });

  it("an agent who was never onboarded is told why there is no form", async () => {
    mockFetch({ "GET /bff/api/agents/me": { status: 404, body: { error: { code: "not_found", message: "agent not found" } } } });
    renderPage(agent);
    expect(await screen.findByText("You haven't been onboarded yet. Ask your office manager.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
  });

  it("staff choose the listing agent from onboarded agents", async () => {
    let sent: { agentEmail?: string } = {};
    mockFetch({
      "GET /bff/api/agents": {
        body: { items: [sampleAgent(), sampleAgent({ id: "a-2", name: "Casey Lister", email: "casey@brokerflow.example" })], page: { page: 1, pageSize: 100, total: 2 } },
      },
      "POST /bff/api/listings": ({ body }) => {
        sent = JSON.parse(String(body)) as { agentEmail?: string };
        return { status: 201, body: sampleListing() };
      },
    });
    renderPage(officeManager);
    await screen.findByRole("option", { name: "Casey Lister (Downtown)" });
    await userEvent.selectOptions(screen.getByLabelText("Listing agent"), "casey@brokerflow.example");
    await fillProperty();
    await submit();
    await screen.findByText("listing page");
    expect(sent.agentEmail).toBe("casey@brokerflow.example");
  });

  it("checks the form before sending", async () => {
    const fetch = mockFetch({ "GET /bff/api/agents/me": { body: sampleAgent() } });
    renderPage(agent);
    await screen.findByText("Riley Agent (agent@brokerflow.example)");
    await submit();
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveTextContent("Street address: Enter the street address.");
    expect(summary).toHaveTextContent("Asking price: Enter an amount from $1 to $100,000,000.");
    expect(fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("shows a failure that names no field above the form", async () => {
    mockFetch({
      "GET /bff/api/agents/me": { body: sampleAgent() },
      "POST /bff/api/listings": {
        status: 503,
        body: { error: { code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." } },
      },
    });
    renderPage(agent);
    await screen.findByText("Riley Agent (agent@brokerflow.example)");
    await fillProperty();
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach backoffice-go right now. Try again.");
  });
});
