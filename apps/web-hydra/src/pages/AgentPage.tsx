import { zodResolver } from "@hookform/resolvers/zod";
import { LicenseInput, type LicenseFormInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import { api, ApiError, errorMessage, type Agent } from "../api";
import { applyServerErrors, Field, flattenErrors } from "../components/form";
import { ReasonForm } from "../components/ReasonForm";
import { StatusChip } from "../components/StatusChip";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { formatDate, personName } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const dt = "text-muted";
const row = "flex flex-wrap gap-x-2";

/** Demo step 2: the managing broker verifies or rejects the license; the office manager corrects a rejected one. */
export function AgentPage() {
  const { id = "" } = useParams();
  const { data: agent, error, replace } = useLoad(id, () => api.agent(id));
  const canVerify = useSession((s) => s.permissions["license:verify"] !== undefined);
  const canCorrect = useSession((s) => s.permissions["agent:onboard"] !== undefined);

  if (!agent && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Agent not found">
        <ButtonLink to="/agents">Back to agents</ButtonLink>
      </EmptyState>
    );
  }
  if (!agent) {
    return error !== undefined ? (
      <p role="alert" className={noticeClass("danger")}>{`Couldn't load the agent: ${errorMessage(error)}`}</p>
    ) : (
      <p className="text-muted">Loading agent…</p>
    );
  }

  return (
    <>
      <PageHeader back={{ to: "/agents", label: "Agents" }} title={agent.name} actions={<StatusChip status={agent.status} />} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <section aria-labelledby="details-heading">
            <h2 id="details-heading" className="mb-3 text-lg font-semibold">
              Details
            </h2>
            <dl className="space-y-2 text-sm">
              <div className={row}>
                <dt className={dt}>Email</dt>
                <dd>{agent.email}</dd>
              </div>
              <div className={row}>
                <dt className={dt}>Office</dt>
                <dd>{`${agent.office.name} (${agent.office.region})`}</dd>
              </div>
              <div className={row}>
                <dt className={dt}>Onboarded</dt>
                <dd>{formatDate(agent.createdAt)}</dd>
              </div>
              <div className={row}>
                <dt className={dt}>May publish listings</dt>
                <dd>{agent.mayList ? "Yes" : "Not yet"}</dd>
              </div>
            </dl>
          </section>
        </Card>
        <LicenseCard agent={agent} canVerify={canVerify} canCorrect={canCorrect} onChange={replace} />
      </div>
    </>
  );
}

interface LicenseCardProps {
  agent: Agent;
  canVerify: boolean;
  canCorrect: boolean;
  onChange: (agent: Agent) => void;
}

function LicenseCard({ agent, canVerify, canCorrect, onChange }: LicenseCardProps) {
  const l = agent.license;
  const [mode, setMode] = useState<"idle" | "rejecting" | "correcting">("idle");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function decide(change: () => Promise<Agent>) {
    setPending(true);
    setFailure(undefined);
    try {
      onChange(await change());
      setMode("idle");
    } catch (err) {
      setFailure(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <section aria-labelledby="license-heading">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="license-heading" className="text-lg font-semibold">
            License
          </h2>
          <StatusChip status={l.status} />
        </div>
        <dl className="space-y-2 text-sm">
          <div className={row}>
            <dt className={dt}>State and number</dt>
            <dd>{`${l.state} ${l.number}`}</dd>
          </div>
          <div className={row}>
            <dt className={dt}>Expires</dt>
            <dd>{formatDate(l.expiresOn)}</dd>
          </div>
          {l.decidedAt && (
            <div className={row}>
              <dt className={dt}>Decided</dt>
              <dd>{`${formatDate(l.decidedAt)} by ${personName(l.decidedBy)}`}</dd>
            </div>
          )}
          {l.rejectionReason && (
            <div className={row}>
              <dt className={dt}>Reason</dt>
              <dd>{l.rejectionReason}</dd>
            </div>
          )}
        </dl>

        {failure && (
          <p role="alert" className={`${noticeClass("danger")} mt-4`}>
            {failure}
          </p>
        )}

        {l.status === "pending" && canVerify && mode === "idle" && (
          <div className="mt-4 flex gap-2">
            <Button variant="primary" disabled={pending} onClick={() => void decide(() => api.verifyLicense(agent.id))}>
              {pending ? "Saving…" : "Verify"}
            </Button>
            <Button disabled={pending} onClick={() => setMode("rejecting")}>
              Reject
            </Button>
          </div>
        )}
        {mode === "rejecting" && (
          <ReasonForm
            label="Reason for rejecting"
            required
            submitLabel="Reject license"
            pending={pending}
            onSubmit={(reason) => void decide(() => api.rejectLicense(agent.id, reason))}
            onCancel={() => setMode("idle")}
          />
        )}

        {l.status === "rejected" && canCorrect && mode === "idle" && (
          <Button className="mt-4" onClick={() => setMode("correcting")}>
            Correct license
          </Button>
        )}
        {mode === "correcting" && (
          <CorrectLicenseForm
            agent={agent}
            onDone={(updated) => {
              onChange(updated);
              setMode("idle");
            }}
            onCancel={() => setMode("idle")}
          />
        )}
      </section>
    </Card>
  );
}

const LICENSE_FIELDS = ["state", "number", "expiresOn"];

function CorrectLicenseForm({ agent, onDone, onCancel }: { agent: Agent; onDone: (agent: Agent) => void; onCancel: () => void }) {
  const [formError, setFormError] = useState<string>();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LicenseFormInput, unknown, LicenseInput>({
    resolver: zodResolver(LicenseInput),
    defaultValues: { state: agent.license.state, number: agent.license.number, expiresOn: agent.license.expiresOn },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  const onValid = async (values: LicenseInput) => {
    setFormError(undefined);
    try {
      onDone(await api.updateLicense(agent.id, values));
    } catch (err) {
      setFormError(applyServerErrors(err, LICENSE_FIELDS, setError));
    }
  };

  return (
    <form onSubmit={handleSubmit(onValid)} noValidate className="mt-4 rounded-md border border-line bg-canvas p-3">
      <h3 className="mb-3 text-sm font-semibold">Correct license</h3>
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field field="state" label="State" error={errorFor("state")}>
          {(control) => <input {...register("state")} {...control} maxLength={2} autoCapitalize="characters" />}
        </Field>
        <Field field="number" label="Number" error={errorFor("number")}>
          {(control) => <input {...register("number")} {...control} maxLength={30} />}
        </Field>
        <Field field="expiresOn" label="Expiry" error={errorFor("expiresOn")}>
          {(control) => <input {...register("expiresOn")} {...control} type="date" />}
        </Field>
      </div>
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : "Save and send for verification"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
