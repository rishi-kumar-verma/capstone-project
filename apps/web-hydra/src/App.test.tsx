import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AppRoutes } from "./App";
import { SessionProvider } from "./session";
import { coordinator, finance, flags, mockFetch, renderAt, sampleDeal } from "./test-utils";

const dealsPage = { items: [sampleDeal()], page: { page: 1, pageSize: 20, total: 1 } };

function renderApp(path: string) {
  return renderAt(
    <SessionProvider>
      <AppRoutes />
    </SessionProvider>,
    path,
  );
}

describe("App", () => {
  it("sends anonymous users to the login page, then back where they were", async () => {
    let signedIn = false;
    mockFetch({
      "GET /bff/session": () => (signedIn ? { body: { user: coordinator, flags } } : { status: 401, body: { error: { code: "unauthorized", message: "Please sign in" } } }),
      "POST /bff/login": ({ body }) => {
        const { password } = JSON.parse(String(body)) as { password: string };
        if (password !== "right") return { status: 401, body: { error: { code: "unauthorized", message: "Invalid username or password" } } };
        signedIn = true;
        return { body: { user: coordinator } };
      },
      "GET /bff/api/deals": { body: dealsPage },
    });
    renderApp("/deals");
    await userEvent.type(await screen.findByLabelText("Username"), "coordinator");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid username or password");

    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "right");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Deals" })).toBeInTheDocument();
  });

  it("shows New deal only to coordinators", async () => {
    mockFetch({ "GET /bff/session": { body: { user: finance, flags } }, "GET /bff/api/deals": { body: dealsPage } });
    renderApp("/deals");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Deals" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /new deal/i })).not.toBeInTheDocument();
    expect(screen.getByText("Avery Finance")).toBeInTheDocument();
  });

  it("lets coordinators reach the new deal form, and blocks others", async () => {
    mockFetch({ "GET /bff/session": { body: { user: coordinator, flags } }, "GET /bff/api/deals": { body: dealsPage } });
    renderApp("/deals");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("link", { name: "New deal" }));
    expect(await screen.findByRole("heading", { name: "New deal" })).toBeInTheDocument();
  });

  it("explains when a role cannot create deals", async () => {
    mockFetch({ "GET /bff/session": { body: { user: finance, flags } } });
    renderApp("/deals/new");
    expect(await screen.findByText(/only transaction coordinators/i)).toBeInTheDocument();
  });

  it("hides the System page when its flag is off", async () => {
    mockFetch({
      "GET /bff/session": { body: { user: finance, flags: { ...flags, systemStatusPage: false } } },
      "GET /bff/api/deals": { body: dealsPage },
    });
    renderApp("/system");
    expect(await screen.findByRole("heading", { name: "Deals" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "System" })).not.toBeInTheDocument();
  });

  it("signs out", async () => {
    let signedIn = true;
    mockFetch({
      "GET /bff/session": () => (signedIn ? { body: { user: coordinator, flags } } : { status: 401, body: {} }),
      "GET /bff/api/deals": { body: dealsPage },
      "POST /bff/logout": () => {
        signedIn = false;
        return { status: 204 };
      },
    });
    renderApp("/deals");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Username")).toBeInTheDocument();
  });
});
