import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { milestone, sampleTransaction } from "../test-utils";
import { Timeline } from "./Timeline";

function rowFor(title: string) {
  return screen.getByRole("heading", { name: title }).closest("li")!;
}

describe("Timeline", () => {
  it("shows all six milestones in order with due dates and health", () => {
    render(<Timeline milestones={sampleTransaction().milestones} canComplete onComplete={vi.fn()} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(6);
    expect(within(items[0]!).getByRole("heading")).toHaveTextContent("Earnest money deposit");
    expect(within(items[5]!).getByRole("heading")).toHaveTextContent("Closing");
    expect(within(rowFor("Appraisal")).getByText("Jan 25, 2027")).toBeInTheDocument();
    expect(within(rowFor("Appraisal")).getByText("At risk")).toBeInTheDocument();
  });

  it("shows completion details for done milestones", () => {
    render(<Timeline milestones={sampleTransaction().milestones} canComplete onComplete={vi.fn()} />);
    const row = rowFor("Earnest money deposit");
    expect(within(row).getByText(/Receipt #44/)).toBeInTheDocument();
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  });

  it("disables Mark done while dependencies are open and says why", () => {
    render(<Timeline milestones={sampleTransaction().milestones} canComplete onComplete={vi.fn()} />);
    const button = within(rowFor("Financing approval")).getByRole("button", { name: /mark done/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Waiting on Appraisal");
    expect(within(rowFor("Home inspection")).getByRole("button", { name: /mark done/i })).toBeEnabled();
  });

  it("asks for optional evidence, then completes", async () => {
    const onComplete = vi.fn(async () => undefined);
    render(<Timeline milestones={sampleTransaction().milestones} canComplete evidence onComplete={onComplete} />);
    const row = rowFor("Home inspection");
    await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
    await userEvent.type(within(row).getByLabelText(/evidence/i), "Report uploaded");
    await userEvent.click(within(row).getByRole("button", { name: /confirm/i }));
    expect(onComplete).toHaveBeenCalledWith("m-inspection", "Report uploaded");
  });

  it("can cancel the evidence step", async () => {
    const onComplete = vi.fn();
    render(<Timeline milestones={sampleTransaction().milestones} canComplete evidence onComplete={onComplete} />);
    const row = rowFor("Home inspection");
    await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
    await userEvent.click(within(row).getByRole("button", { name: /cancel/i }));
    expect(within(row).queryByLabelText(/evidence/i)).not.toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("completes in one click when evidence capture is off", async () => {
    const onComplete = vi.fn(async () => undefined);
    render(<Timeline milestones={[milestone("inspection")]} canComplete onComplete={onComplete} />);
    await userEvent.click(screen.getByRole("button", { name: /mark done/i }));
    expect(onComplete).toHaveBeenCalledWith("m-inspection", undefined);
  });

  it("hides actions for read-only viewers", () => {
    render(<Timeline milestones={sampleTransaction().milestones} canComplete={false} onComplete={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
