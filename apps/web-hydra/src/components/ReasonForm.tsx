import { useId, useState } from "react";
import { Button, errorTextClass, inputClass, labelClass } from "./ui";

interface ReasonFormProps {
  label: string;
  /** A required reason refuses a blank one; an optional one says "(optional)". */
  required?: boolean;
  submitLabel: string;
  pending: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}

/** Asks for a reason inline, as completing a milestone asks for evidence. */
export function ReasonForm({ label, required = false, submitLabel, pending, onSubmit, onCancel }: ReasonFormProps) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  return (
    <form
      noValidate
      className="mt-3 max-w-md rounded-md border border-line bg-canvas p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = reason.trim();
        if (required && !trimmed) {
          setMissing(true);
          return;
        }
        onSubmit(trimmed);
      }}
    >
      <label htmlFor={`${id}-reason`} className={labelClass}>
        {required ? label : `${label} (optional)`}
      </label>
      <input
        id={`${id}-reason`}
        className={inputClass(missing)}
        value={reason}
        maxLength={500}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-error` : undefined}
        onChange={(e) => {
          setReason(e.target.value);
          setMissing(false);
        }}
        autoFocus
      />
      {missing && (
        <p id={`${id}-error`} className={errorTextClass}>
          Give a reason.
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <Button type="submit" variant="danger" size="sm" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
