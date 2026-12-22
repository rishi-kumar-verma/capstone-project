import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PartnerTask, User } from "../api";
import { broker, coordinator, finance, mockFetch, partnerTask, renderAt, signIn, type MockResponse } from "../test-utils";
import { PartnerTasksSection } from "./PartnerTasksSection";

const TASKS = "GET /bff/api/transactions/d-1/partner-tasks";
const ASSIGN = "POST /bff/api/transactions/d-1/partner-tasks";
const STATUS = "POST /bff/api/transactions/d-1/partner-tasks/t-1/status";

const list = (...items: PartnerTask[]): MockResponse => ({ body: { items } });
const failure = (status: number, code: string, message: string): MockResponse => ({ status, body: { error: { code, message } } });
const unavailable = "Can't reach partner-python right now. Try again.";

/** The task after one more change. */
const changed = (status: PartnerTask["status"], note?: string, task = partnerTask()): PartnerTask => ({
  ...task,
  status,
  health: status === "done" ? "complete" : task.health,
  history: [{ status, note, recordedBy: "u-coordinator", recordedAt: "2027-01-08T10:00:00.000Z" }, ...task.history],
});
const titleTask = partnerTask({ id: "t-2", partnerType: "title", title: "Title search", company: "Lone Star Title" });

function renderSection(user: User = coordinator, { active = true, path = "/transactions/d-1", onChanged = () => undefined } = {}) {
  signIn(user);
  return renderAt(<PartnerTasksSection transactionId="d-1" active={active} onChanged={onChanged} />, path);
}

const row = (title = "Loan approval") => screen.findByRole("listitem", { name: title });
const heading = (name: string) => screen.getByRole("heading", { name });
const buttons = () => screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
/** What the changes sent: their Idempotency-Key and their body. */
const sent = (fetch: ReturnType<typeof mockFetch>) =>
  fetch.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([, init]) => ({ key: new Headers(init!.headers).get("Idempotency-Key"), body: JSON.parse(String(init!.body)) as unknown }));

describe("the list", () => {
  it("shows each task in the order it was assigned, with its partner, due time, status and health", async () => {
    mockFetch({ [TASKS]: list(partnerTask({ health: "due_soon" }), changed("done", undefined, titleTask)) });
    renderSection(finance);
    expect(screen.getByText("Loading partner tasks…")).toBeInTheDocument();
    const loan = await row();
    expect(loan).toHaveTextContent(/Mortgage · First Bank · Due Jan 27, \d\d:\d\d/);
    expect(within(loan).getByText("Assigned")).toBeInTheDocument();
    expect(within(loan).getByText("Due soon")).toBeInTheDocument();
    const tasks = within(screen.getByRole("list", { name: "Partner tasks" })).getAllByRole("listitem");
    expect(tasks).toHaveLength(2);
    expect(tasks[1]).toHaveAccessibleName("Title search");
    expect(within(tasks[1]!).getByText("Done")).toBeInTheDocument();
    expect(within(tasks[1]!).getByText("Complete")).toBeInTheDocument();
    expect(screen.queryByText("Loading partner tasks…")).not.toBeInTheDocument();
  });

  it("shows the latest note, with the status it explains and who recorded it when", async () => {
    const noted = changed("in_progress", undefined, changed("blocked", "No tax return", changed("escalated", "Old news")));
    mockFetch({ [TASKS]: list(noted, titleTask) });
    renderSection(finance);
    const loan = await row();
    expect(loan).toHaveTextContent(/Blocked: No tax return · Casey Coordinator, Jan 8, \d\d:\d\d/);
    expect(loan).not.toHaveTextContent("Old news");
    expect(within(loan).getByText("In progress")).toBeInTheDocument();
    expect(await row("Title search")).not.toHaveTextContent("Casey Coordinator");
  });

  it("says when there are none", async () => {
    mockFetch({ [TASKS]: list() });
    renderSection(finance);
    expect(await screen.findByText("No partner tasks yet.")).toBeInTheDocument();
  });

  it("offers Retry while the tasks aren't available, and keeps the focus in the section", async () => {
    let answer = failure(503, "service_unavailable", "x");
    mockFetch({ [TASKS]: () => answer });
    renderSection();
    expect(await screen.findByRole("alert")).toHaveTextContent("Partner tasks aren't available right now.");
    expect(buttons()).toEqual(["Retry"]);
    answer = list(partnerTask());
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await row()).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(heading("Partner tasks")).toHaveFocus();
  });

  it("comes into view when the link asks for it", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    mockFetch({ [TASKS]: list(partnerTask()) });
    const { unmount } = renderSection(finance, { path: "/transactions/d-1#partner-tasks" });
    expect(scroll).not.toHaveBeenCalled();
    await row();
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect((scroll.mock.contexts[0] as Element).id).toBe("partner-tasks");
    unmount();
    renderSection(finance);
    await row();
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});

describe("who sees which actions", () => {
  const all = ["Start", "Blocked", "Escalate", "Mark done"].map((action) => `${action}: Loan approval (First Bank)`);

  it.each([
    ["the coordinator assigns and updates", coordinator, true, ["Assign task", ...all]],
    ["a task left open on a closed transaction can still be finished", coordinator, false, all],
    ["the broker reads", broker, true, []],
    ["finance reads", finance, true, []],
  ] as const)("%s", async (_name, user, active, expected) => {
    mockFetch({ [TASKS]: list(partnerTask(), changed("done", undefined, titleTask)) });
    renderSection(user, { active });
    await row();
    expect(buttons()).toEqual(expected);
  });

  it.each([
    ["in_progress", ["Blocked", "Escalate", "Mark done"]],
    ["blocked", ["Start", "Escalate", "Mark done"]],
    ["escalated", ["Start", "Blocked", "Mark done"]],
    ["done", []],
  ] as const)("leaves out the current status: %s", async (status, expected) => {
    mockFetch({ [TASKS]: list(changed(status)) });
    renderSection();
    expect(within(await row()).queryAllByRole("button").map((b) => b.textContent)).toEqual(expected);
  });
});

describe("updating", () => {
  it.each([
    ["Start", "in_progress", "In progress", "Loan approval marked in progress"],
    ["Mark done", "done", "Done", "Loan approval marked done"],
  ] as const)("%s saves at once and shows the result", async (button, status, chip, notice) => {
    let answer!: (response: MockResponse) => void;
    const onChanged = vi.fn();
    const fetch = mockFetch({ [TASKS]: list(partnerTask(), titleTask), [STATUS]: () => new Promise((resolve) => (answer = resolve)) });
    renderSection(coordinator, { onChanged });
    const loan = within(await row());
    await userEvent.click(loan.getByRole("button", { name: `${button}: Loan approval (First Bank)` }));

    // One change at a time, on any task.
    expect(await loan.findByText("Saving…")).toBeInTheDocument();
    for (const other of screen.getAllByRole("button")) expect(other).toBeDisabled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(sent(fetch)).toEqual([{ key: null, body: { status } }]);

    answer({ body: changed(status) });
    expect(await loan.findByText(chip)).toBeInTheDocument();
    expect(screen.getByText(notice)).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(heading("Loan approval")).toHaveFocus();
    // The other task is still there, as it was.
    expect(within(await row("Title search")).getByText("Assigned")).toBeInTheDocument();
  });

  it.each([
    ["Blocked", "What is blocking it?", "Mark blocked", "blocked"],
    ["Escalate", "Why escalate it?", "Escalate task", "escalated"],
  ] as const)("%s asks for a note first", async (button, question, submit, status) => {
    const fetch = mockFetch({ [TASKS]: list(partnerTask()), [STATUS]: { body: changed(status, "No tax return") } });
    renderSection();
    const loan = within(await row());
    const open = `${button}: Loan approval (First Bank)`;
    await userEvent.click(loan.getByRole("button", { name: open }));
    expect(loan.getByLabelText(question)).toHaveFocus();
    await userEvent.click(loan.getByRole("button", { name: "Cancel" }));
    expect(loan.getByRole("button", { name: open })).toHaveFocus();

    await userEvent.click(loan.getByRole("button", { name: open }));
    await userEvent.click(loan.getByRole("button", { name: submit }));
    expect(loan.getByLabelText(question)).toHaveAccessibleDescription("Give a reason.");
    expect(sent(fetch)).toEqual([]);

    await userEvent.type(loan.getByLabelText(question), " No tax return ");
    await userEvent.click(loan.getByRole("button", { name: submit }));
    expect(await screen.findByText(`Loan approval marked ${status}`)).toBeInTheDocument();
    expect(sent(fetch)).toEqual([{ key: null, body: { status, note: "No tax return" } }]);
    expect(loan.queryByLabelText(question)).not.toBeInTheDocument();
    expect(await row()).toHaveTextContent("No tax return · Casey Coordinator");
    expect(heading("Loan approval")).toHaveFocus();
  });

  it("shows a conflict's message next to the task as it stands now", async () => {
    const answers = [list(partnerTask()), list(changed("done"))];
    const onChanged = vi.fn();
    mockFetch({ [TASKS]: () => answers.shift()!, [STATUS]: failure(409, "conflict", "This task is already done.") });
    renderSection(coordinator, { onChanged });
    const loan = within(await row());
    await userEvent.click(loan.getByRole("button", { name: "Blocked: Loan approval (First Bank)" }));
    await userEvent.type(loan.getByLabelText("What is blocking it?"), "No tax return");
    await userEvent.click(loan.getByRole("button", { name: "Mark blocked" }));
    expect(await loan.findByRole("alert")).toHaveTextContent("This task is already done.");
    expect(loan.getByText("Done")).toBeInTheDocument();
    expect(loan.queryByRole("button")).not.toBeInTheDocument();
    expect(heading("Loan approval")).toHaveFocus();
    // Somebody else changed the task: the rest of the page is out of date too.
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("keeps the note and the focus when saving fails", async () => {
    const onChanged = vi.fn();
    mockFetch({ [TASKS]: list(partnerTask()), [STATUS]: failure(503, "service_unavailable", unavailable) });
    renderSection(coordinator, { onChanged });
    const loan = within(await row());
    await userEvent.click(loan.getByRole("button", { name: "Escalate: Loan approval (First Bank)" }));
    await userEvent.type(loan.getByLabelText("Why escalate it?"), "Late");
    await userEvent.click(loan.getByRole("button", { name: "Escalate task" }));
    expect(await loan.findByRole("alert")).toHaveTextContent(unavailable);
    expect(loan.getByLabelText("Why escalate it?")).toHaveValue("Late");
    expect(loan.getByRole("button", { name: "Escalate task" })).toHaveFocus();
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe("assigning", () => {
  const created = partnerTask({ id: "t-9", partnerType: "escrow", title: "Open escrow and confirm the deposit", company: "Hill Escrow" });

  async function openForm() {
    await userEvent.click(await screen.findByRole("button", { name: "Assign task" }));
    return within(screen.getByRole("form", { name: "Assign task" }));
  }

  async function fillAndSend(form: Awaited<ReturnType<typeof openForm>>) {
    await userEvent.selectOptions(form.getByLabelText("Partner type"), "Escrow");
    await userEvent.type(form.getByLabelText("Company"), "Hill Escrow");
    await userEvent.click(form.getByRole("button", { name: "Assign" }));
  }

  it("sends the form and adds the task at the end of the list", async () => {
    const onChanged = vi.fn();
    const fetch = mockFetch({ [TASKS]: list(titleTask), [ASSIGN]: { status: 201, body: created } });
    renderSection(coordinator, { onChanged });
    const form = await openForm();
    expect(form.getByLabelText("Partner type")).toHaveFocus();
    await fillAndSend(form);

    expect(await row(created.title)).toBeInTheDocument();
    expect(screen.getByText("Open escrow and confirm the deposit assigned to Hill Escrow")).toBeInTheDocument();
    expect(sent(fetch)).toEqual([
      {
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        body: { partnerType: "escrow", title: "Open escrow and confirm the deposit", company: "Hill Escrow", slaHours: 48 },
      },
    ]);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Title search", created.title]);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(heading("Partner tasks")).toHaveFocus();
  });

  it("fills in the title and the time until the user edits them", async () => {
    mockFetch({ [TASKS]: list() });
    renderSection();
    const form = await openForm();
    const type = form.getByLabelText("Partner type");
    const title = form.getByLabelText("What to do");
    const time = form.getByLabelText("Allowed time (hours)");
    await userEvent.selectOptions(type, "Mortgage");
    expect(title).toHaveValue("Loan approval");
    await userEvent.selectOptions(type, "Appraisal");
    expect(title).toHaveValue("Appraisal report");
    expect(time).toHaveValue(336);

    await userEvent.clear(title);
    await userEvent.selectOptions(type, "Inspection");
    expect(title).toHaveValue("");
    expect(time).toHaveValue(168);
    await userEvent.clear(time);
    await userEvent.type(time, "24");
    await userEvent.selectOptions(type, "Title");
    expect(time).toHaveValue(24);
  });

  it("names each field that is wrong, without sending", async () => {
    const fetch = mockFetch({ [TASKS]: list() });
    renderSection();
    const form = await openForm();
    await userEvent.click(form.getByRole("button", { name: "Assign" }));
    expect(await form.findByText("Choose a partner type.")).toBeInTheDocument();
    expect(form.getByLabelText("Partner type")).toHaveFocus();
    expect(form.getByLabelText("What to do")).toHaveAccessibleDescription("Enter what the partner should do.");
    expect(form.getByLabelText("Company")).toHaveAccessibleDescription("Enter the partner's company.");
    expect(form.getByLabelText("Allowed time (hours)")).toHaveAccessibleDescription(/Use a whole number of hours from 1 to 2,160\.$/);
    expect(sent(fetch)).toEqual([]);

    // Filling in a field takes its error away.
    await userEvent.selectOptions(form.getByLabelText("Partner type"), "Escrow");
    await waitFor(() => expect(form.getByLabelText("What to do")).toBeValid());
    expect(form.queryByText("Enter what the partner should do.")).not.toBeInTheDocument();
    expect(form.getByLabelText("Allowed time (hours)")).toHaveAccessibleDescription("It counts from now.");
    expect(form.getByText("Enter the partner's company.")).toBeInTheDocument();
  });

  it("retries with the same key, and uses a new one when the form is opened again", async () => {
    const answers = [failure(503, "service_unavailable", unavailable), { status: 201, body: created }, { status: 201, body: titleTask }];
    const fetch = mockFetch({ [TASKS]: list(), [ASSIGN]: () => answers.shift()! });
    renderSection();
    const form = await openForm();
    await fillAndSend(form);
    expect(await form.findByRole("alert")).toHaveTextContent(unavailable);
    expect(form.getByLabelText("Company")).toHaveValue("Hill Escrow");
    expect(form.getByRole("button", { name: "Assign" })).toHaveFocus();
    await userEvent.click(form.getByRole("button", { name: "Assign" }));
    await row(created.title);

    await fillAndSend(await openForm());
    await row("Title search");
    const keys = sent(fetch).map(({ key }) => key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("names the task the server saved, which a repeated key may have saved before", async () => {
    mockFetch({ [TASKS]: list(), [ASSIGN]: { status: 201, body: titleTask } });
    renderSection();
    await fillAndSend(await openForm());
    expect(await screen.findByText("Title search assigned to Lone Star Title")).toBeInTheDocument();
    expect(screen.queryByText(/assigned to Hill Escrow/)).not.toBeInTheDocument();
  });

  it("puts the server's field errors on the fields", async () => {
    const fields = [{ field: "company", message: "Use at most 100 characters." }];
    mockFetch({ [TASKS]: list(), [ASSIGN]: { status: 400, body: { error: { code: "validation_failed", message: "Request body is invalid", fields } } } });
    renderSection();
    const form = await openForm();
    await fillAndSend(form);
    await waitFor(() => expect(form.getByLabelText("Company")).toHaveAccessibleDescription("Use at most 100 characters."));
    expect(screen.queryByText("Request body is invalid")).not.toBeInTheDocument();
  });

  it("shows a conflict's message and the tasks as they stand now", async () => {
    const answers = [list(), list(titleTask)];
    mockFetch({ [TASKS]: () => answers.shift()!, [ASSIGN]: failure(409, "conflict", "This transaction is not active.") });
    renderSection();
    const form = await openForm();
    await fillAndSend(form);
    expect(await row("Title search")).toBeInTheDocument();
    expect(form.getByRole("alert")).toHaveTextContent("This transaction is not active.");
  });

  it("gives the focus back to its button when it is cancelled", async () => {
    mockFetch({ [TASKS]: list() });
    renderSection();
    const form = await openForm();
    await userEvent.click(form.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign task" })).toHaveFocus();
  });
});
