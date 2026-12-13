const LABELS: Record<string, string> = {
  on_track: "On track",
  at_risk: "At risk",
  overdue: "Overdue",
  complete: "Complete",
};

function Icon({ health }: { health: string }) {
  const svg = { width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": true, focusable: false } as const;
  switch (health) {
    case "complete":
      return (
        <svg {...svg}>
          <path
            d="M3 8.5l3 3 7-7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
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
  return (
    <span className={`badge badge--${health}`}>
      <Icon health={health} />
      <span>{LABELS[health] ?? "Unknown"}</span>
    </span>
  );
}
