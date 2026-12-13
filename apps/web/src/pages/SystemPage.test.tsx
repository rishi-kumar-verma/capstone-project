import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { mockFetch, renderAt } from "../test-utils";
import { SystemPage } from "./SystemPage";

describe("SystemPage", () => {
  it("lists service health and refreshes", async () => {
    const fetch = mockFetch({
      "GET /bff/api/system/health": {
        body: {
          gateway: { state: "ok", version: "1.2.0" },
          services: [
            { name: "deal-orchestrator", state: "ok", version: "1.2.0", checks: { database: "ok" } },
            { name: "partner-coordination", state: "down", version: null, checks: { error: "unreachable" } },
          ],
        },
      },
    });
    renderAt(<SystemPage />);
    const row = (await screen.findByText("partner-coordination")).closest("tr")!;
    expect(within(row).getByText("Down")).toBeInTheDocument();
    expect(within(row).getByText("error: unreachable")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 services healthy")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("shows errors", async () => {
    mockFetch({ "GET /bff/api/system/health": { status: 502, body: { error: { code: "gateway_unavailable", message: "The API gateway is unavailable" } } } });
    renderAt(<SystemPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The API gateway is unavailable");
  });
});
