import { zodResolver } from "@hookform/resolvers/zod";
import { RegisterPropertyRequest, type RegisterPropertyInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { api, ApiError, errorMessage, type Agent } from "../api";
import { applyServerErrors, ErrorSummary, Field, flattenErrors } from "../components/form";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { PROPERTY_TYPES } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const LABELS: Record<string, string> = {
  agentEmail: "Listing agent",
  address: "Street address",
  city: "City",
  state: "State",
  postalCode: "ZIP code",
  type: "Property type",
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  squareFeet: "Square feet",
  sellerName: "Seller name",
  sellerEmail: "Seller email",
  listPrice: "Asking price",
};
const FIELDS = Object.keys(LABELS);

/** Demo step 3: an agent registers a property as a Draft listing; staff register for any onboarded agent. */
export function RegisterPropertyPage() {
  const own = useSession((s) => s.permissions["listing:write"] === "own");
  // An agent lists as themselves (their record, found by their sign-in email); staff choose any onboarded agent.
  const { data, error } = useLoad(own ? "self" : "agents", async (): Promise<{ self?: Agent; agents: Agent[] }> =>
    own ? { self: await api.myAgent(), agents: [] } : { agents: (await api.listAgents({ pageSize: 100 })).items },
  );

  if (own && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Register property">
        <p>You haven't been onboarded yet. Ask your office manager.</p>
        <ButtonLink to="/listings">Back to listings</ButtonLink>
      </EmptyState>
    );
  }
  if (error !== undefined) {
    return <p role="alert" className={noticeClass("danger")}>{`Couldn't load the agents: ${errorMessage(error)}`}</p>;
  }
  if (!data) return <p className="text-muted">Loading…</p>;
  return <RegisterForm self={data.self} agents={data.agents} />;
}

function RegisterForm({ self, agents }: { self?: Agent; agents: Agent[] }) {
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string>();
  const [focusKey, setFocusKey] = useState(0);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterPropertyInput, unknown, RegisterPropertyRequest>({
    resolver: zodResolver(RegisterPropertyRequest),
    shouldFocusError: false,
    defaultValues: {
      agentEmail: self?.email ?? "",
      address: "",
      city: "",
      state: "",
      postalCode: "",
      type: "single_family",
      sellerName: "",
      sellerEmail: "",
    },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;
  const asNumber = { valueAsNumber: true } as const;

  const onValid = async (values: RegisterPropertyRequest) => {
    setFormError(undefined);
    try {
      const listing = await api.registerProperty(values);
      navigate(`/listings/${listing.id}`);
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
        back={{ to: "/listings", label: "Listings" }}
        title="Register property"
        description="The listing is saved as a draft. Publishing it needs a verified, unexpired license."
      />
      <ErrorSummary problems={problems} formError={formError} labels={LABELS} action="save the draft" focusKey={focusKey} />

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <section aria-labelledby="agent-heading">
            <h2 id="agent-heading" className="mb-3 text-lg font-semibold">
              Agent
            </h2>
            {self ? (
              <p className="text-sm">{`${self.name} (${self.email})`}</p>
            ) : (
              <Field field="agentEmail" label="Listing agent" error={errorFor("agentEmail")} className="max-w-md">
                {(control) => (
                  <select {...register("agentEmail")} {...control}>
                    <option value="">Choose an agent</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.email}>
                        {`${a.name} (${a.office.name})`}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="property-heading">
            <h2 id="property-heading" className="mb-4 text-lg font-semibold">
              Property
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field field="address" label="Street address" error={errorFor("address")} className="sm:col-span-2">
                {(control) => <input {...register("address")} {...control} maxLength={120} autoComplete="off" />}
              </Field>
              <Field field="city" label="City" error={errorFor("city")}>
                {(control) => <input {...register("city")} {...control} maxLength={60} />}
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field field="state" label="State" error={errorFor("state")}>
                  {(control) => <input {...register("state")} {...control} maxLength={2} autoCapitalize="characters" />}
                </Field>
                <Field field="postalCode" label="ZIP code" error={errorFor("postalCode")}>
                  {(control) => <input {...register("postalCode")} {...control} maxLength={5} inputMode="numeric" />}
                </Field>
              </div>
              <Field field="type" label="Property type" error={errorFor("type")}>
                {(control) => (
                  <select {...register("type")} {...control}>
                    {Object.entries(PROPERTY_TYPES).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field field="bedrooms" label="Bedrooms" error={errorFor("bedrooms")}>
                {(control) => <input {...register("bedrooms", asNumber)} {...control} type="number" min={0} max={50} step={1} />}
              </Field>
              <Field field="bathrooms" label="Bathrooms" error={errorFor("bathrooms")}>
                {(control) => <input {...register("bathrooms", asNumber)} {...control} type="number" min={0} max={50} step={0.5} />}
              </Field>
              <Field field="squareFeet" label="Square feet" error={errorFor("squareFeet")}>
                {(control) => <input {...register("squareFeet", asNumber)} {...control} type="number" min={1} max={100000} step={1} />}
              </Field>
            </div>
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="sale-heading">
            <h2 id="sale-heading" className="mb-4 text-lg font-semibold">
              Seller and price
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field field="sellerName" label="Seller name" error={errorFor("sellerName")}>
                {(control) => <input {...register("sellerName")} {...control} maxLength={100} />}
              </Field>
              <Field field="sellerEmail" label="Seller email" error={errorFor("sellerEmail")} hint="Optional.">
                {(control) => <input {...register("sellerEmail")} {...control} type="email" />}
              </Field>
              <Field field="listPrice" label="Asking price (USD)" error={errorFor("listPrice")} hint="Whole dollars.">
                {(control) => <input {...register("listPrice", asNumber)} {...control} type="number" min={1} step={1} />}
              </Field>
            </div>
          </section>
        </Card>

        <div className="flex justify-end gap-2">
          <ButtonLink to="/listings" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Saving…" : "Save draft"}
          </Button>
        </div>
      </form>
    </>
  );
}
