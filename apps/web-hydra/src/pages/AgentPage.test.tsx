import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { User } from "../api";
import { broker, mockFetch, officeManager, renderAt, sampleAgent, signIn } from "../test-utils";
import { AgentPage } from "./AgentPage";

function renderPage(user: User) {
  signIn(user);
  return renderAt(
    <Routes>
      <Route path="/agents/:id" element={<AgentPage />} />
    </Routes>,
    "/agents/a-1",
  );
}

const licenseCard = () => screen.getByRole("region", { name: "License" });
const posts = (fetch: ReturnType<typeof mockFetch>) =>
  fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST").map(([url, init]) => [String(url), String((init as RequestInit).body)]);

describe("AgentPage", () => {
  it("shows the agent and a pending license the broker can verify", async () => {
    const verified = sampleAgent({
      status: "active",
      mayList: true,
      license: { ...sampleAgent().license, status: "verified", decidedBy: "u-broker", decidedAt: "2027-01-06T10:00:00Z" },
    });
    const fetch = mockFetch({ "GET /bff/api/agents/a-1": { body: sampleAgent() }, "POST /bff/api/agents/a-1/license/verify": { body: verified } });
    renderPage(broker);
    expect(await screen.findByRole("heading", { name: "Riley Agent" })).toBeInTheDocument();
    expect(screen.getByText("agent@brokerflow.example")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("Pending")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("TX TX-0612345")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await within(licenseCard()).findByText("Verified")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("Jan 6, 2027 by Taylor Broker")).toBeInTheDocument();
    expect(screen.getByText("Yes")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Verify" })).not.toBeInTheDocument();
    expect(posts(fetch)).toEqual([["/bff/api/agents/a-1/license/verify", "{}"]]);
  });

  it("asks for a reason before rejecting", async () => {
    const rejected = sampleAgent({
      license: { ...sampleAgent().license, status: "rejected", decidedBy: "u-broker", decidedAt: "2027-01-06T10:00:00Z", rejectionReason: "Number does not match" },
    });
    const fetch = mockFetch({ "GET /bff/api/agents/a-1": { body: sampleAgent() }, "POST /bff/api/agents/a-1/license/reject": { body: rejected } });
    renderPage(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Reject" }));
    await userEvent.click(screen.getByRole("button", { name: "Reject license" }));
    expect(screen.getByText("Give a reason.")).toBeInTheDocument();
    expect(screen.getByLabelText("Reason for rejecting")).toHaveAttribute("aria-invalid", "true");
    expect(posts(fetch)).toEqual([]);

    await userEvent.type(screen.getByLabelText("Reason for rejecting"), " Number does not match ");
    await userEvent.click(screen.getByRole("button", { name: "Reject license" }));
    expect(await within(licenseCard()).findByText("Rejected")).toBeInTheDocument();
    expect(within(licenseCard()).getByText("Number does not match")).toBeInTheDocument();
    expect(posts(fetch)).toEqual([["/bff/api/agents/a-1/license/reject", JSON.stringify({ reason: "Number does not match" })]]);
  });

  it("shows a refused decision with its reason", async () => {
    mockFetch({
      "GET /bff/api/agents/a-1": { body: sampleAgent() },
      "POST /bff/api/agents/a-1/license/verify": { status: 409, body: { error: { code: "conflict", message: "Only a pending license can be verified or rejected." } } },
    });
    renderPage(broker);
    await userEvent.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only a pending license can be verified or rejected.");
  });

  it("lets the office manager correct a rejected license, but not decide one", async () => {
    const rejected = sampleAgent({ license: { ...sampleAgent().license, status: "rejected", rejectionReason: "Number does not match" } });
    let sent: unknown;
    mockFetch({
      "GET /bff/api/agents/a-1": { body: rejected },
      "PUT /bff/api/agents/a-1/license": ({ body }) => {
        sent = JSON.parse(String(body));
        return { body: sampleAgent({ license: { ...sampleAgent().license, number: "TX-0612346" } }) };
      },
    });
    renderPage(officeManager);
    await userEvent.click(await screen.findByRole("button", { name: "Correct license" }));
    const number = screen.getByLabelText("Number");
    await userEvent.clear(number);
    await userEvent.type(number, "TX-0612346");
    await userEvent.click(screen.getByRole("button", { name: "Save and send for verification" }));
    expect(await within(licenseCard()).findByText("Pending")).toBeInTheDocument();
    expect(sent).toEqual({ state: "TX", number: "TX-0612346", expiresOn: "2028-06-30" });
    // Pending again, but deciding is the broker's.
    expect(screen.queryByRole("button", { name: "Verify" })).not.toBeInTheDocument();
  });

  it("says when the agent does not exist", async () => {
    mockFetch({ "GET /bff/api/agents/a-1": { status: 404, body: { error: { code: "not_found", message: "agent not found" } } } });
    renderPage(broker);
    expect(await screen.findByRole("heading", { name: "Agent not found" })).toBeInTheDocument();
  });
});
