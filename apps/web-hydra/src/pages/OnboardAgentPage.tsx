import { zodResolver } from "@hookform/resolvers/zod";
import { OnboardAgentRequest, type OnboardAgentInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { api, errorMessage } from "../api";
import { applyServerErrors, ErrorSummary, Field, flattenErrors } from "../components/form";
import { Button, ButtonLink, Card, noticeClass, PageHeader } from "../components/ui";
import { useLoad } from "../useLoad";

const LABELS: Record<string, string> = {
  name: "Name",
  email: "Email",
  officeId: "Office",
  "license.state": "License state",
  "license.number": "License number",
  "license.expiresOn": "License expiry",
};
const FIELDS = Object.keys(LABELS);

/** Demo step 1: the office manager onboards an agent with their license, pending a broker's decision. */
export function OnboardAgentPage() {
  const navigate = useNavigate();
  const offices = useLoad("offices", api.offices);
  const [formError, setFormError] = useState<string>();
  const [focusKey, setFocusKey] = useState(0);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<OnboardAgentInput, unknown, OnboardAgentRequest>({
    resolver: zodResolver(OnboardAgentRequest),
    shouldFocusError: false,
    defaultValues: { name: "", email: "", officeId: "", license: { state: "", number: "", expiresOn: "" } },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  const onValid = async (values: OnboardAgentRequest) => {
    setFormError(undefined);
    try {
      const agent = await api.onboardAgent(values);
      navigate(`/agents/${agent.id}`);
    } catch (err) {
      setFormError(applyServerErrors(err, FIELDS, setError));
      setFocusKey((n) => n + 1);
    }
  };
  const onInvalid = () => {
    setFormError(undefined);
    setFocusKey((n) => n + 1);
  };

  return (
    <>
      <PageHeader
        back={{ to: "/agents", label: "Agents" }}
        title="Onboard agent"
        description="The agent starts as Onboarding. A managing broker then verifies or rejects the license."
      />
      <ErrorSummary problems={problems} formError={formError} labels={LABELS} action="onboard the agent" focusKey={focusKey} />

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <section aria-labelledby="agent-heading">
            <h2 id="agent-heading" className="mb-4 text-lg font-semibold">
              Agent
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field field="name" label="Name" error={errorFor("name")}>
                {(control) => <input {...register("name")} {...control} maxLength={100} autoComplete="off" />}
              </Field>
              <Field field="email" label="Email" error={errorFor("email")} hint="The email they sign in with.">
                {(control) => <input {...register("email")} {...control} type="email" autoComplete="off" />}
              </Field>
              <Field field="officeId" label="Office" error={errorFor("officeId")}>
                {(control) => (
                  <select {...register("officeId")} {...control}>
                    <option value="">Choose an office</option>
                    {offices.data?.items.map((o) => (
                      <option key={o.id} value={o.id}>
                        {`${o.name} (${o.region})`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            {offices.error !== undefined && (
              <p className={`${noticeClass("warning")} mt-4`}>{`Couldn't load the offices: ${errorMessage(offices.error)}`}</p>
            )}
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="license-heading">
            <h2 id="license-heading" className="mb-4 text-lg font-semibold">
              License
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field field="license.state" label="License state" error={errorFor("license.state")} hint="Two letters, e.g. TX.">
                {(control) => <input {...register("license.state")} {...control} maxLength={2} autoCapitalize="characters" />}
              </Field>
              <Field field="license.number" label="License number" error={errorFor("license.number")}>
                {(control) => <input {...register("license.number")} {...control} maxLength={30} />}
              </Field>
              <Field field="license.expiresOn" label="License expiry" error={errorFor("license.expiresOn")}>
                {(control) => <input {...register("license.expiresOn")} {...control} type="date" />}
              </Field>
            </div>
          </section>
        </Card>

        <div className="flex justify-end gap-2">
          <ButtonLink to="/agents" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Onboarding…" : "Onboard agent"}
          </Button>
        </div>
      </form>
    </>
  );
}
