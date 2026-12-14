/** Decorative brand mark; the visible product name always sits next to it. */
export function Logo({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="logo">
      <rect width="32" height="32" rx="7" fill="currentColor" />
      <path d="M8 17l8-7 8 7v8h-5v-5h-6v5H8z" fill="#fff" />
    </svg>
  );
}
