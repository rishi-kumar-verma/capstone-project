import type { Milestone, PartnerTask } from "../api";
import { TASK_HEALTH } from "../format";

type Health = Milestone["health"] | PartnerTask["health"];

const LABELS: Record<string, string> = { ...TASK_HEALTH, at_risk: "At risk", complete: "Complete" };

/**
 * Mark colours (badge icons, timeline markers, the dashboard's health bars), checked with the dataviz
 * palette validator against white: at-risk is amber, not brown, so it stays distinct from overdue red
 * for protan and deutan readers. Text in badges keeps darker shades for 4.5:1 contrast.
 */
export const HEALTH_COLORS: Record<Health, string> = {
  on_track: "#0369a1",
  at_risk: "#d97706",
  due_soon: "#d97706",
  overdue: "#b91c1c",
  complete: "#166534",
};

const STYLES: Record<Health, string> = {
  on_track: "bg-accent-50 text-accent-800 border-accent-100",
  at_risk: "bg-warning-50 text-warning-800 border-warning-200",
  due_soon: "bg-warning-50 text-warning-800 border-warning-200",
  overdue: "bg-danger-50 text-danger-700 border-danger-200",
  complete: "bg-success-50 text-success-700 border-success-200",
};

export function healthLabel(health: string): string {
  return LABELS[health] ?? "Unknown";
}

function Icon({ health }: { health: string }) {
  const svg = { width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": true, focusable: false } as const;
  switch (health) {
    case "complete":
      return (
        <svg {...svg}>
          <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "at_risk":
    case "due_soon":
      return (
        <svg {...svg}>
          <path d="M8 1.5l7 13H1z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M8 6v4M8 12v.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "overdue":
      return (
        <svg {...svg}>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M8 4.5V8l2.5 2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg {...svg}>
          <circle cx="8" cy="8" r="4" fill="currentColor" />
        </svg>
      );
  }
}

/** A milestone's or partner task's health, shown as icon + text so it never relies on colour alone. */
export function HealthBadge({ health }: { health: string }) {
  const style = STYLES[health as Health] ?? "bg-subtle text-muted border-line";
  return (
    <span data-health={health} className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${style}`}>
      <span className="inline-flex" style={{ color: HEALTH_COLORS[health as Health] }}>
        <Icon health={health} />
      </span>
      <span>{healthLabel(health)}</span>
    </span>
  );
}
