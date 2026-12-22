import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HealthBadge } from "./HealthBadge";

describe("HealthBadge", () => {
  it.each([
    ["on_track", "On track"],
    ["at_risk", "At risk"],
    ["due_soon", "Due soon"],
    ["overdue", "Overdue"],
    ["complete", "Complete"],
    ["mystery", "Unknown"],
  ])("labels %s as %s (text, not colour alone)", (health, label) => {
    render(<HealthBadge health={health} />);
    const badge = screen.getByText(label);
    expect(badge.closest("[data-health]")).toHaveAttribute("data-health", health);
  });
});
