import { CalculateCommissionRequest } from "@brokerflow/api-contracts";
import { useState, type FormEvent } from "react";
import { api, ApiError, errorMessage, type Commission } from "../api";
import { formatDollars, formatPercent, percentToBps } from "../format";
import type { Change } from "../useChanges";
import { useLoad } from "../useLoad";
import { Field } from "./form";
import { Button, noticeClass } from "./ui";

const FIELDS = ["planId", "rateBps", "referralPayee"];

interface CalculateCommissionFormProps {
  transactionId: string;
  busy: boolean;
  onChange: (change: Change<Commission>) => Promise<boolean>;
  onCalculated: () => void;
  /** Without it there is no Cancel: a transaction with no commission has nothing to go back to. */
  onCancel?: () => void;
}

/** Works out a commission from a plan and a rate. Mount it afresh each time it is opened. */
export function CalculateCommissionForm({
  transactionId,
  busy,
  onChange,
  onCalculated,
  onCancel,
}: CalculateCommissionFormProps) {
  // One key per opened form: a retried submit cannot calculate twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { data, error, reload } = useLoad("plans", () => api.commissionPlans());
  const [planId, setPlanId] = useState("");
  const [rate, setRate] = useState("3");
  const [payee, setPayee] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const plans = data?.items ?? [];
  const chosen = planId || plans[0]?.id || "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(undefined);
    const origin = document.activeElement;
    const parsed = CalculateCommissionRequest.safeParse({
      planId: chosen,
      rateBps: percentToBps(rate),
      referralPayee: payee,
    });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(
          parsed.error.issues
            .map((i) => [String(i.path[0]), i.message])
            .reverse(),
        ),
      );
      return;
    }
    setErrors({});
    setSaving(true);
    await onChange({
      item: "calculate",
      done: "Commission calculated",
      origin,
      run: async () => {
        try {
          const commission = await api.calculateCommission(
            transactionId,
            parsed.data,
            idempotencyKey,
          );
          onCalculated();
          return commission;
        } catch (err) {
          const fields =
            err instanceof ApiError
              ? err.fields.filter((f) => FIELDS.includes(f.field))
              : [];
          setErrors(
            Object.fromEntries(fields.map((f) => [f.field, f.message])),
          );
          setFormError(fields.length > 0 ? undefined : errorMessage(err));
          throw err;
        }
      },
    });
    setSaving(false);
  }

  return (
    <form
      noValidate
      aria-label="Calculate commission"
      className="mb-4 rounded-md border border-line bg-canvas p-3"
      onSubmit={submit}
    >
      {error !== undefined && (
        <p
          role="alert"
          className={`${noticeClass("danger")} mb-3 flex flex-wrap items-center justify-between gap-3`}
        >
          <span>The commission plans aren't available right now.</span>
          <Button size="sm" onClick={reload}>
            Retry
          </Button>
        </p>
      )}
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      {!data && error === undefined && (
        <p className="text-sm text-muted">Loading the plans…</p>
      )}
      {data && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field field="planId" label="Plan" error={errors.planId}>
            {(control) => (
              <select
                {...control}
                value={chosen}
                onChange={(e) => setPlanId(e.target.value)}
              >
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {`${plan.name} - agent ${formatPercent(plan.agentSplitBps)}, fee ${formatDollars(plan.brokerageFee)}, referral ${formatPercent(plan.referralBps)}`}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field field="rateBps" label="Rate (%)" error={errors.rateBps}>
            {(control) => (
              <input
                {...control}
                value={rate}
                inputMode="decimal"
                autoComplete="off"
                onChange={(e) => setRate(e.target.value)}
              />
            )}
          </Field>
          <Field
            field="referralPayee"
            label="Referred by (optional)"
            error={errors.referralPayee}
          >
            {(control) => (
              <input
                {...control}
                value={payee}
                maxLength={120}
                autoComplete="off"
                onChange={(e) => setPayee(e.target.value)}
              />
            )}
          </Field>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={busy || saving || plans.length === 0}
        >
          {saving ? "Saving…" : "Calculate"}
        </Button>
        {onCancel && (
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={onCancel}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
