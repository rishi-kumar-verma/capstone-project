import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeAll, describe, expect, it } from "vitest";
import { AppRoutes, SessionLoader } from "./App";
import { admin, compliance, coordinator, finance, flags, mockFetch, sampleTransaction, sessionView } from "./test-utils";

const transactionsPage = { items: [sampleTransaction()], page: { page: 1, pageSize: 20, total: 1 } };
const unauthorized = { status: 401, body: { error: { code: "unauthorized", message: "Please sign in" } } };

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionLoader />
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe("App", () => {
  // The lazy dashboard pulls in Recharts; transforming it on first import can take seconds on a busy
  // machine. Warm it here so the test below checks lazy loading, not the transform's speed.
  beforeAll(async () => {
    await import("./pages/DashboardPage");
  }, 60_000);

  it("sends anonymous users to the login page, then back where they were", async () => {
    let signedIn = false;
    mockFetch({
      "GET /bff/session": () => (signedIn ? { body: sessionView(coordinator) } : unauthorized),
      "POST /bff/login": ({ body }) => {
        const { password } = JSON.parse(String(body)) as { password: string };
        if (password !== "right") return { status: 401, body: { error: { code: "invalid_credentials", message: "Invalid username or password" } } };
        signedIn = true;
        return { body: { user: coordinator, permissions: sessionView(coordinator).permissions } };
      },
      "GET /bff/api/transactions": { body: transactionsPage },
    });
    renderApp("/transactions?status=active");
    await userEvent.type(await screen.findByLabelText("Username"), "coordinator");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid username or password");

    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "right");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Transactions" })).toBeInTheDocument();
  });

  it("shows a loading state until the session is known", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) }, "GET /bff/api/transactions": { body: transactionsPage } });
    renderApp("/transactions");
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Transactions" })).toBeInTheDocument();
  });

  it("lets coordinators reach the new transaction form", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(coordinator) }, "GET /bff/api/transactions": { body: transactionsPage } });
    renderApp("/transactions");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("link", { name: "New transaction" }));
    expect(await screen.findByRole("heading", { name: "New transaction" })).toBeInTheDocument();
  });

  it("blocks roles without transaction:create from /transactions/new", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) } });
    renderApp("/transactions/new");
    expect(await screen.findByText("Your role can't open new transactions.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Property address")).not.toBeInTheDocument();
  });

  it("blocks roles without audit:read from /audit", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) } });
    renderApp("/audit");
    expect(await screen.findByText("Your role can't open the audit log.")).toBeInTheDocument();
  });

  it("opens the review list for the reviewer only", async () => {
    mockFetch({
      "GET /bff/session": { body: sessionView(compliance) },
      "GET /bff/api/compliance/files": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } },
    });
    const { unmount } = renderApp("/compliance");
    expect(await screen.findByRole("heading", { name: "Compliance reviews" })).toBeInTheDocument();
    unmount();
    mockFetch({ "GET /bff/session": { body: sessionView(coordinator) } });
    renderApp("/compliance");
    expect(await screen.findByText("Your role can't review compliance files.")).toBeInTheDocument();
  });

  it("opens the partner tasks for roles with partner:read only", async () => {
    mockFetch({
      "GET /bff/session": { body: sessionView(coordinator) },
      "GET /bff/api/partner-tasks": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } },
    });
    const { unmount } = renderApp("/partner-tasks");
    expect(await screen.findByRole("heading", { name: "Partner tasks" })).toBeInTheDocument();
    unmount();
    mockFetch({ "GET /bff/session": { body: sessionView(finance) } });
    renderApp("/partner-tasks");
    expect(await screen.findByText("Your role can't see partner tasks.")).toBeInTheDocument();
  });

  it("opens the System page for roles with system:health while its flag is on", async () => {
    mockFetch({
      "GET /bff/session": { body: sessionView(admin) },
      "GET /bff/api/system/health": { body: { gateway: { state: "ok", version: "1" }, services: [] } },
    });
    renderApp("/system");
    expect(await screen.findByRole("heading", { name: "System status" })).toBeInTheDocument();
  });

  it("sends others away from /system", async () => {
    mockFetch({
      "GET /bff/session": { body: sessionView(admin, { flags: { ...flags, systemStatusPage: false } }) },
      "GET /bff/api/transactions": { body: transactionsPage },
    });
    renderApp("/system");
    expect(await screen.findByRole("heading", { name: "Transactions" })).toBeInTheDocument();
  });

  it("loads the dashboard on demand", async () => {
    mockFetch({
      "GET /bff/session": { body: sessionView(finance) },
      "GET /bff/api/transactions/stats": {
        body: { byStatus: { active: 1, closed: 0, cancelled: 0 }, milestonesByHealth: { on_track: 5, at_risk: 0, overdue: 0, complete: 1 } },
      },
    });
    renderApp("/dashboard");
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
    expect(await screen.findByRole("figure", { name: "Milestones by health" })).toBeInTheDocument();
  });

  it("shows a not-found page inside the app", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) } });
    renderApp("/nowhere");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it("signs out", async () => {
    let signedIn = true;
    mockFetch({
      "GET /bff/session": () => (signedIn ? { body: sessionView(coordinator) } : unauthorized),
      "GET /bff/api/transactions": { body: transactionsPage },
      "POST /bff/logout": () => {
        signedIn = false;
        return { status: 204 };
      },
    });
    renderApp("/transactions");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();
  });

  it("returns to sign-in when the session expires mid-use", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) }, "GET /bff/api/transactions": unauthorized });
    renderApp("/transactions");
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();
  });
});
