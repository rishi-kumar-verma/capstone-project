import { zodResolver } from "@hookform/resolvers/zod";
import {
  AssignPartnerTaskRequest,
  MAX_PARTNER_COMPANY,
  MAX_PARTNER_TASK_TITLE,
  MAX_SLA_HOURS,
  PARTNER_TASK_DEFAULTS,
  PartnerType,
} from "@brokerflow/api-contracts";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { api, type PartnerTask } from "../api";
import { PARTNER_TYPES } from "../format";
import type { Change } from "../useChanges";
import { applyServerErrors, Field } from "./form";
import { Button, noticeClass } from "./ui";

/** What the form holds before validation. */
type FormValues = (typeof AssignPartnerTaskRequest)["_zod"]["input"];
const FIELDS = ["partnerType", "title", "company", "slaHours"];

interface AssignTaskFormProps {
  transactionId: string;
  busy: boolean;
  onChange: (change: Change<PartnerTask>) => Promise<boolean>;
  onAssigned: () => void;
  onCancel: () => void;
}

/** Assigns a task to an outside partner. Mount it afresh each time it is opened. */
export function AssignTaskForm({ transactionId, busy, onChange, onAssigned, onCancel }: AssignTaskFormProps) {
  // One key per opened form: a retried submit (e.g. after a timeout) cannot assign the task twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string>();
  const edited = useRef({ title: false, slaHours: false });
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitted, isSubmitting },
  } = useForm<FormValues, unknown, AssignPartnerTaskRequest>({
    resolver: zodResolver(AssignPartnerTaskRequest),
    defaultValues: { title: "", company: "" },
  });

  /** Choosing a type fills in what the user has not edited. */
  function fillIn(type: PartnerType | "") {
    if (!type) return;
    const { title, slaHours } = PARTNER_TASK_DEFAULTS[type];
    const options = { shouldValidate: isSubmitted }; // takes away the error of a field that was empty
    if (!edited.current.title) setValue("title", title, options);
    if (!edited.current.slaHours) setValue("slaHours", slaHours, options);
  }

  const assign = (values: AssignPartnerTaskRequest, origin: Element | null) => {
    setFormError(undefined);
    return onChange({
      item: "assign", // no row has this name: the form shows its own problem
      // The saved task: a repeated key answers with the one it saved first.
      done: (task) => `${task.title} assigned to ${task.company}`,
      origin,
      run: async () => {
        try {
          const task = await api.assignPartnerTask(transactionId, values, idempotencyKey);
          onAssigned(); // before the change counts as finished, so that the focus doesn't return to this form
          return task;
        } catch (err) {
          setFormError(applyServerErrors(err, FIELDS, setError));
          throw err;
        }
      },
    });
  };

  return (
    <form
      noValidate
      aria-labelledby="assign-heading"
      className="mb-4 rounded-md border border-line bg-canvas p-3"
      onSubmit={(e) => {
        // Validating takes a moment, and the button that has the focus now is disabled meanwhile.
        const origin = document.activeElement;
        void handleSubmit((values) => assign(values, origin))(e);
      }}
    >
      <h3 id="assign-heading" className="mb-3 text-sm font-semibold">
        Assign task
      </h3>
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field field="partnerType" label="Partner type" error={errors.partnerType?.message}>
          {(control) => (
            <select {...register("partnerType", { onChange: (e: { target: { value: PartnerType | "" } }) => fillIn(e.target.value) })} {...control} autoFocus>
              <option value="">Choose a type</option>
              {PartnerType.options.map((type) => (
                <option key={type} value={type}>
                  {PARTNER_TYPES[type]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field field="title" label="What to do" error={errors.title?.message}>
          {(control) => <input {...register("title", { onChange: () => (edited.current.title = true) })} {...control} maxLength={MAX_PARTNER_TASK_TITLE} />}
        </Field>
        <Field field="company" label="Company" error={errors.company?.message}>
          {(control) => <input {...register("company")} {...control} maxLength={MAX_PARTNER_COMPANY} autoComplete="off" />}
        </Field>
        <Field field="slaHours" label="Allowed time (hours)" hint="It counts from now." error={errors.slaHours?.message}>
          {(control) => (
            <input
              {...register("slaHours", { valueAsNumber: true, onChange: () => (edited.current.slaHours = true) })}
              {...control}
              type="number"
              min={1}
              max={MAX_SLA_HOURS}
              step={1}
            />
          )}
        </Field>
      </div>
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy || isSubmitting}>
          {isSubmitting ? "Saving…" : "Assign"}
        </Button>
        <Button variant="ghost" size="sm" disabled={isSubmitting} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
