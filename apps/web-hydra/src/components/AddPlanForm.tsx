import { CreateCommissionPlanRequest } from "@brokerflow/api-contracts";
import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage } from "../api";
import { percentToBps } from "../format";
import { Field } from "./form";
import { Button, noticeClass } from "./ui";

const FIELDS = ["name", "agentSplitBps", "brokerageFee", "referralBps"];
const BLANK = { name: "", split: "", fee: "", referral: "" };

/** Adds a commission plan. The user types percentages and dollars; the service gets basis points and dollars. */
export function AddPlanForm({ onAdded }: { onAdded: () => void }) {
  const [values, setValues] = useState(BLANK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [saving, setSaving] = useState(false);
  // One key per attempt at the same plan: a retried submit cannot add it twice. A new plan gets a new key.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const set = (name: keyof typeof BLANK) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [name]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(undefined);
    const fee = values.fee.trim() === "" ? undefined : Number(values.fee);
    const parsed = CreateCommissionPlanRequest.safeParse({
      name: values.name,
      agentSplitBps: percentToBps(values.split),
      brokerageFee: fee === undefined || Number.isNaN(fee) ? undefined : fee,
      referralBps: percentToBps(values.referral),
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message]).reverse()));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.createCommissionPlan(parsed.data, idempotencyKey);
      setValues(BLANK);
      setIdempotencyKey(crypto.randomUUID());
      onAdded();
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields.filter((f) => FIELDS.includes(f.field)) : [];
      setErrors(Object.fromEntries(fields.map((f) => [f.field, f.message])));
      setFormError(fields.length > 0 ? undefined : errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form noValidate aria-labelledby="add-plan-heading" className="mb-4 rounded-md border border-line bg-white p-4" onSubmit={submit}>
      <h2 id="add-plan-heading" className="mb-3 text-lg font-semibold">
        New plan
      </h2>
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field field="name" label="Plan name" error={errors.name}>
          {(control) => <input {...control} value={values.name} maxLength={80} autoComplete="off" onChange={set("name")} />}
        </Field>
        <Field field="agentSplitBps" label="Agent split (%)" error={errors.agentSplitBps}>
          {(control) => <input {...control} value={values.split} inputMode="decimal" autoComplete="off" onChange={set("split")} />}
        </Field>
        <Field field="brokerageFee" label="Brokerage fee ($)" error={errors.brokerageFee}>
          {(control) => <input {...control} value={values.fee} inputMode="decimal" autoComplete="off" onChange={set("fee")} />}
        </Field>
        <Field field="referralBps" label="Referral fee (%)" error={errors.referralBps}>
          {(control) => <input {...control} value={values.referral} inputMode="decimal" autoComplete="off" onChange={set("referral")} />}
        </Field>
      </div>
      <div className="mt-3">
        <Button type="submit" variant="primary" size="sm" disabled={saving}>
          {saving ? "Saving…" : "Add plan"}
        </Button>
      </div>
    </form>
  );
}
