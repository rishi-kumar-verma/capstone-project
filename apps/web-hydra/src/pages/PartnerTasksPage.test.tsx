import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { PartnerTask } from "../api";
import { broker, mockFetch, partnerTask, renderAt, signIn } from "../test-utils";
import { PartnerTasksPage } from "./PartnerTasksPage";

const TASKS = "GET /bff/api/partner-tasks";
const page = (items: PartnerTask[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

function renderPage(path = "/partner-tasks") {
  signIn(broker);
  return renderAt(<PartnerTasksPage />, path);
}
const lastUrl = (fetch: ReturnType<typeof mockFetch>) => String(fetch.mock.calls.at(-1)![0]);

describe("PartnerTasksPage", () => {
  it("lists the open tasks, each linked to the tasks of its transaction", async () => {
    const second = partnerTask({ id: "t-2", transactionId: "d-2", address: "7 Oak Ave", partnerType: "title" });
    const fetch = mockFetch({ [TASKS]: page([partnerTask({ status: "blocked", health: "overdue" }), second]) });
    renderPage();
    expect(screen.getByText("Loading partner tasks…")).toBeInTheDocument();
    const link = await screen.findByRole("link", { name: "12 Harbour St" });
    expect(link).toHaveAttribute("href", "/transactions/d-1#partner-tasks");
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Address", "Task", "Partner", "Company", "Due", "Status", "Health"]);
    const cells = within(link.closest("tr")!).getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells).toEqual(["12 Harbour St", "Loan approval", "Mortgage", "First Bank", expect.stringMatching(/^Jan 27, \d\d:\d\d$/), "Blocked", "Overdue"]);
    expect(screen.getByRole("link", { name: "7 Oak Ave" })).toHaveAttribute("href", "/transactions/d-2#partner-tasks");
    expect(lastUrl(fetch)).toBe("/bff/api/partner-tasks?page=1&pageSize=20");
  });

  it("keeps each status and health on one line", async () => {
    mockFetch({ [TASKS]: page([partnerTask({ status: "in_progress", health: "on_track" })]) });
    renderPage();
    const row = (await screen.findByRole("link", { name: "12 Harbour St" })).closest("tr")!;
    const [status, health] = within(row).getAllByRole("cell").slice(-2);
    expect(status!.firstElementChild).toHaveClass("whitespace-nowrap");
    expect(health!.firstElementChild).toHaveClass("whitespace-nowrap");
  });

  it("keeps the filters and the page in the URL", async () => {
    const fetch = mockFetch({ [TASKS]: page([partnerTask()], 45) });
    renderPage("/partner-tasks?partnerType=mortgage&health=overdue");
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(screen.getByLabelText("Partner type")).toHaveValue("mortgage");
    expect(screen.getByLabelText("Health")).toHaveValue("overdue");
    expect(lastUrl(fetch)).toBe("/bff/api/partner-tasks?partnerType=mortgage&health=overdue&page=1&pageSize=20");

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/partner-tasks?partnerType=mortgage&health=overdue&page=2&pageSize=20");

    // A new filter starts at the first page.
    await userEvent.selectOptions(screen.getByLabelText("Partner type"), "All");
    await userEvent.selectOptions(screen.getByLabelText("Health"), "Due soon");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/partner-tasks?health=due_soon&page=1&pageSize=20");
  });

  it.each([
    ["/partner-tasks", "No partner tasks are open right now."],
    ["/partner-tasks?health=overdue", "No open tasks match these filters."],
  ])("says so when %s is empty", async (path, message) => {
    mockFetch({ [TASKS]: page([]) });
    renderPage(path);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("opens the last page when the page asked for is past the end", async () => {
    const fetch = mockFetch({ [TASKS]: ({ url }) => (url.includes("page=3") ? page([], 25, 3) : page([partnerTask()], 25, 2)) });
    renderPage("/partner-tasks?partnerType=mortgage&page=3");
    expect(await screen.findByRole("link", { name: "12 Harbour St" })).toBeInTheDocument();
    expect(fetch.mock.calls.map((call) => String(call[0]))).toEqual([
      "/bff/api/partner-tasks?partnerType=mortgage&page=3&pageSize=20",
      "/bff/api/partner-tasks?partnerType=mortgage&page=2&pageSize=20",
    ]);
  });

  it.each([["?page=-2"], ["?partnerType=foo"], ["?health=complete"], ["?health="]])("asks only for what exists, for %s", async (query) => {
    const fetch = mockFetch({ [TASKS]: page([partnerTask()]) });
    renderPage(`/partner-tasks${query}`);
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/partner-tasks?page=1&pageSize=20");
    expect(screen.getByLabelText("Partner type")).toHaveValue("");
    expect(screen.getByLabelText("Health")).toHaveValue("");
  });

  it("says when the list can't be loaded", async () => {
    mockFetch({ [TASKS]: { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the partner tasks: A backing service is unavailable");
  });
});
