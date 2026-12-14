import { useEffect, useRef, type ReactNode } from "react";
import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { ApiError, errorMessage, type FieldError } from "../api";
import { errorTextClass, hintClass, inputClass, labelClass, noticeClass } from "./ui";

/** "license.state" -> "f-license-state" */
export function fieldId(field: string): string {
  return `f-${field.replaceAll(".", "-")}`;
}

/** React Hook Form's nested errors as a flat list, in form order. */
export function flattenErrors(node: unknown, path = "", out: FieldError[] = []): FieldError[] {
  if (!node || typeof node !== "object") return out;
  const entry = node as Record<string, unknown>;
  if (path && typeof entry.message === "string" && entry.message) out.push({ field: path, message: entry.message });
  for (const [key, child] of Object.entries(entry)) {
    if (key === "message" || key === "type" || key === "types" || key === "ref") continue;
    flattenErrors(child, key === "root" ? path : path ? `${path}.${key}` : key, out);
  }
  return out;
}

/** What a form control needs: its id, the invalid state and the ids of its hint and error. */
export interface ControlProps {
  id: string;
  className: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

interface FieldProps {
  field: string;
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  children: (control: ControlProps) => ReactNode;
}

/** A labelled control with its hint and its error, wired for screen readers. */
export function Field({ field, label, error, hint, className, children }: FieldProps) {
  const id = fieldId(field);
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const control: ControlProps = {
    id,
    className: inputClass(!!error),
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [hintId, errorId].filter(Boolean).join(" ") || undefined,
  };
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children(control)}
      {hint && (
        <p id={hintId} className={hintClass}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={errorTextClass}>
          {error}
        </p>
      )}
    </div>
  );
}

interface ErrorSummaryProps {
  problems: FieldError[];
  formError?: string;
  /** Field -> label, for the links. */
  labels: Record<string, string>;
  /** Completes "Fix 2 problems to …". */
  action: string;
  /** Takes focus each time this grows (a submit found problems). */
  focusKey: number;
}

/** The summary above a form: the form's own error and a link to each field's problem. */
export function ErrorSummary({ problems, formError, labels, action, focusKey }: ErrorSummaryProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusKey > 0) ref.current?.focus();
  }, [focusKey]);
  if (problems.length === 0 && !formError) return null;
  return (
    <div role="alert" tabIndex={-1} ref={ref} className={`${noticeClass("danger")} mb-5 focus:outline-none`}>
      {formError && <p className={problems.length > 0 ? "mb-2" : ""}>{formError}</p>}
      {problems.length > 0 && (
        <>
          <p className="font-semibold">
            Fix {problems.length} {problems.length === 1 ? "problem" : "problems"} to {action}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {problems.map((p) => (
              <li key={`${p.field}:${p.message}`}>
                <a href={`#${fieldId(p.field)}`} className="text-danger-700 underline">
                  {labels[p.field] ?? p.field}: {p.message}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * Puts the server's field errors on the fields this form shows. Returns the message to show for the whole
 * form when the server named no field, or a field the form does not have.
 */
export function applyServerErrors<T extends FieldValues>(err: unknown, fields: readonly string[], setError: UseFormSetError<T>): string | undefined {
  const reported = err instanceof ApiError ? err.fields : [];
  const known = reported.filter((f) => fields.includes(f.field));
  for (const f of known) setError(f.field as Path<T>, { type: "server", message: f.message });
  return known.length === 0 || known.length < reported.length ? errorMessage(err) : undefined;
}
