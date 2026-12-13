import type { Milestone } from "../api";

type Health = Milestone["health"];

const LABELS: Record<Health, string> = {
  on_track: "On track",
  at_risk: "At risk",
  overdue: "Overdue",
  complete: "Complete",
};

/** Badge colours; the dashboard's health chart uses the same colours. */
export const HEALTH_COLORS: Record<Health, string> = {
  on_track: "#0369a1",
  at_risk: "#92400e",
  overdue: "#b91c1c",
  complete: "#166534",
};

const STYLES: Record<Health, string> = {
  on_track: "bg-accent-50 text-accent-800 border-accent-100",
  at_risk: "bg-warning-50 text-warning-800 border-warning-200",
  overdue: "bg-danger-50 text-danger-700 border-danger-200",
  complete: "bg-success-50 text-success-700 border-success-200",
};

export function healthLabel(health: string): string {
  return LABELS[health as Health] ?? "Unknown";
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

/** Milestone health shown as icon + text so it never relies on colour alone. */
export function HealthBadge({ health }: { health: string }) {
  const style = STYLES[health as Health] ?? "bg-subtle text-muted border-line";
  return (
    <span data-health={health} className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${style}`}>
      <Icon health={health} />
      <span>{healthLabel(health)}</span>
    </span>
  );
}
