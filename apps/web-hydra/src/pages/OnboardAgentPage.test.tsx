import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { mockFetch, officeManager, renderAt, sampleAgent, signIn } from "../test-utils";
import { OnboardAgentPage } from "./OnboardAgentPage";

const offices = { body: { items: [{ id: "o-1", name: "Downtown", region: "Central" }, { id: "o-2", name: "Uptown", region: "North" }] } };

function renderPage() {
  signIn(officeManager);
  return renderAt(
    <Routes>
      <Route path="/agents/new" element={<OnboardAgentPage />} />
      <Route path="/agents/:id" element={<p>agent page</p>} />
    </Routes>,
    "/agents/new",
  );
}

async function fill() {
  await userEvent.type(screen.getByLabelText("Name"), "Riley Agent");
  await userEvent.type(screen.getByLabelText("Email"), "agent@brokerflow.example");
  await screen.findByRole("option", { name: "Downtown (Central)" });
  await userEvent.selectOptions(screen.getByLabelText("Office"), "o-1");
  await userEvent.type(screen.getByLabelText("License state"), "tx");
  await userEvent.type(screen.getByLabelText("License number"), "TX-0612345");
  await userEvent.type(screen.getByLabelText("License expiry"), "2028-06-30");
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Onboard agent" }));

describe("OnboardAgentPage", () => {
  it("checks the form before sending", async () => {
    const fetch = mockFetch({ "GET /bff/api/offices": offices });
    renderPage();
    await screen.findByRole("option", { name: "Downtown (Central)" });
    await submit();
    const summary = await screen.findByRole("alert");
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent("Name: Enter the agent's name.");
    expect(summary).toHaveTextContent("Office: Choose one of the offices.");
    expect(summary).toHaveTextContent("License number: Use up to 30 letters, digits and dashes.");
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
  });

  it("onboards the agent and opens their page", async () => {
    let sent: unknown;
    mockFetch({
      "GET /bff/api/offices": offices,
      "POST /bff/api/agents": ({ body }) => {
        sent = JSON.parse(String(body));
        return { status: 201, body: sampleAgent() };
      },
    });
    renderPage();
    await fill();
    await submit();
    expect(await screen.findByText("agent page")).toBeInTheDocument();
    expect(sent).toEqual({
      name: "Riley Agent",
      email: "agent@brokerflow.example",
      officeId: "o-1",
      license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" },
    });
  });

  it("puts the service's refusal on the email field", async () => {
    mockFetch({
      "GET /bff/api/offices": offices,
      "POST /bff/api/agents": {
        status: 400,
        body: { error: { code: "validation_failed", message: "agent is invalid", fields: [{ field: "email", message: "An agent with this email is already onboarded." }] } },
      },
    });
    renderPage();
    await fill();
    await submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Email: An agent with this email is already onboarded.");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(/already onboarded/);
  });
});
