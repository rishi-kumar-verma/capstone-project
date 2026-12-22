// Small Tailwind building blocks shared by the pages. Sizes keep 44 px targets on touch screens.
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link, type LinkProps } from "react-router";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "md" | "sm";

const BASE =
  "inline-flex items-center justify-center gap-2 rounded-md font-semibold no-underline transition-colors " +
  "hover:no-underline disabled:cursor-not-allowed disabled:opacity-60 " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-700 focus-visible:ring-offset-2";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-brand-700 text-white hover:bg-brand-800 shadow-sm",
  secondary: "border border-line bg-white text-ink hover:bg-subtle shadow-sm",
  ghost: "text-brand-800 hover:bg-brand-50",
  danger: "bg-danger-700 text-white hover:bg-danger-700/90",
};

const SIZES: Record<ButtonSize, string> = {
  md: "min-h-10 px-4 text-sm pointer-coarse:min-h-11",
  sm: "min-h-8 px-3 text-sm pointer-coarse:min-h-11",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra = ""): string {
  return [BASE, VARIANTS[variant], SIZES[size], extra].filter(Boolean).join(" ");
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({ variant, size, className = "", type = "button", ...props }: ButtonProps) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

interface ButtonLinkProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function ButtonLink({ variant, size, className = "", ...props }: ButtonLinkProps) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}

export function Card({ children, className = "", flush = false }: { children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <div className={`rounded-lg border border-line bg-white shadow-sm ${flush ? "" : "p-4 sm:p-5"} ${className}`}>{children}</div>
  );
}

interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
}

export function PageHeader({ title, description, back, actions }: PageHeaderProps) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && (
          <p className="mb-1 text-sm">
            <Link to={back.to}>{back.label}</Link>
          </p>
        )}
        {typeof title === "string" ? <h1 className="text-2xl font-bold leading-tight">{title}</h1> : title}
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export type Tone = "info" | "success" | "warning" | "danger";

const TONES: Record<Tone, string> = {
  info: "border-accent-100 bg-accent-50 text-accent-800",
  success: "border-success-200 bg-success-50 text-success-700",
  warning: "border-warning-200 bg-warning-50 text-warning-800",
  danger: "border-danger-200 bg-danger-50 text-danger-700",
};

export function noticeClass(tone: Tone): string {
  return `rounded-md border px-4 py-3 text-sm ${TONES[tone]}`;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      {children && <div className="mt-2 flex flex-col items-center gap-3 text-sm text-muted">{children}</div>}
    </div>
  );
}

const CHIPS: Record<string, string> = {
  active: "bg-accent-100 text-accent-800",
  closed: "bg-success-50 text-success-700",
  cancelled: "bg-subtle text-muted",
  ok: "bg-success-50 text-success-700",
  degraded: "bg-warning-50 text-warning-800",
  down: "bg-danger-50 text-danger-700",
};

export function Chip({ kind, children }: { kind: string; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${CHIPS[kind] ?? CHIPS.cancelled}`}>
      {children}
    </span>
  );
}

/** Text inputs and selects. */
export function inputClass(invalid = false): string {
  return (
    "block w-full rounded-md border bg-white px-3 py-2 text-sm text-ink shadow-sm min-h-10 pointer-coarse:min-h-11 " +
    "placeholder:text-muted/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-700 " +
    (invalid ? "border-danger-700" : "border-field")
  );
}

export const labelClass = "mb-1 block text-sm font-medium text-ink";
export const hintClass = "mt-1 text-xs text-muted";
export const errorTextClass = "mt-1 text-sm font-medium text-danger-700";
