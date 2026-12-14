import { zodResolver } from "@hookform/resolvers/zod";
import { CreateTransactionRequest, type CreateTransactionInput, type PartyRole } from "@brokerflow/api-contracts";
import { useEffect, useRef, useState } from "react";
import { useFieldArray, useForm, type FieldErrors, type Path } from "react-hook-form";
import { useNavigate } from "react-router";
import { api, ApiError, errorMessage, type FieldError } from "../api";
import {
  Button,
  ButtonLink,
  Card,
  errorTextClass,
  hintClass,
  inputClass,
  labelClass,
  noticeClass,
  PageHeader,
} from "../components/ui";
import { PARTY_ROLES } from "../format";
import { useSession } from "../store/session";

// The schema's input type: what the form holds before validation (blank optional fields become absent).
type FormValues = CreateTransactionInput;
type PartyFields = FormValues["parties"][number];

const MAX_PARTIES = 10;
const PARTY_FIELDS = ["role", "name", "email", "organization"] as const;

const FIELD_LABELS: Record<string, string> = {
  propertyAddress: "Property address",
  office: "Office",
  acceptedDate: "Offer accepted",
  closingDate: "Closing date",
  parties: "Parties",
};

/** "parties.0.email" -> "f-parties-0-email" */
export function fieldId(field: string): string {
  return `f-${field.replaceAll(".", "-")}`;
}

function fieldLabel(field: string): string {
  const match = /^parties\.(\d+)\.(\w+)$/.exec(field);
  if (match) return `Party ${Number(match[1]) + 1} ${match[2]}`;
  return FIELD_LABELS[field] ?? field;
}

/** Form paths the server may name; anything else is reported for the whole form. */
const FORM_FIELD = /^(propertyAddress|office|acceptedDate|closingDate|parties|parties\.\d+\.(role|name|email|organization))$/;

/** React Hook Form's nested errors as a flat list, in form order. */
function flattenErrors(node: unknown, path = "", out: FieldError[] = []): FieldError[] {
  if (!node || typeof node !== "object") return out;
  const entry = node as Record<string, unknown>;
  if (path && typeof entry.message === "string" && entry.message) out.push({ field: path, message: entry.message });
  for (const [key, child] of Object.entries(entry)) {
    if (key === "message" || key === "type" || key === "types" || key === "ref") continue;
    flattenErrors(child, key === "root" ? path : path ? `${path}.${key}` : key, out);
  }
  return out;
}

const blankParty = (role: PartyRole): PartyFields => ({ role, name: "", email: "", organization: "" });

export function NewTransactionPage() {
  const navigate = useNavigate();
  const user = useSession((s) => s.user);
  const ownScope = useSession((s) => s.permissions["transaction:create"] === "own");
  // One key per form: a retried submit (e.g. after a timeout) cannot create the transaction twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string>();
  const [focusSummary, setFocusSummary] = useState(0);
  const summaryRef = useRef<HTMLDivElement>(null);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, CreateTransactionRequest>({
    resolver: zodResolver(CreateTransactionRequest),
    // The error summary takes focus instead of the first field.
    shouldFocusError: false,
    defaultValues: {
      propertyAddress: "",
      office: "",
      acceptedDate: "",
      closingDate: "",
      parties: [
        blankParty("buyer"),
        blankParty("seller"),
        // Agents may open only transactions they are on, so they start as the buyer's agent.
        ...(ownScope && user ? [{ role: "buyer_agent" as const, name: user.name, email: user.email, organization: "" }] : []),
      ],
    },
  });
  const parties = useFieldArray({ control, name: "parties" });

  useEffect(() => {
    if (focusSummary > 0) summaryRef.current?.focus();
  }, [focusSummary]);

  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  function describedBy(field: string, hintId?: string) {
    const error = errorFor(field);
    return {
      id: fieldId(field),
      "aria-invalid": error ? true : undefined,
      "aria-describedby": [hintId, error ? `${fieldId(field)}-error` : undefined].filter(Boolean).join(" ") || undefined,
    };
  }

  const errorText = (field: string) => {
    const error = errorFor(field);
    return error ? (
      <p id={`${fieldId(field)}-error`} className={errorTextClass}>
        {error}
      </p>
    ) : null;
  };

  const onValid = async (values: CreateTransactionRequest) => {
    setFormError(undefined);
    try {
      const transaction = await api.createTransaction(values, idempotencyKey);
      navigate(`/transactions/${transaction.id}`);
    } catch (err) {
      const fields = err instanceof ApiError ? err.fields : [];
      const known = fields.filter((f) => FORM_FIELD.test(f.field));
      for (const f of known) setError(f.field as Path<FormValues>, { type: "server", message: f.message });
      if (known.length === 0 || known.length < fields.length) setFormError(errorMessage(err));
      setFocusSummary((n) => n + 1);
    }
  };

  const onInvalid = (_: FieldErrors<FormValues>) => {
    setFormError(undefined);
    setFocusSummary((n) => n + 1);
  };

  const showSummary = problems.length > 0 || formError !== undefined;

  return (
    <>
      <PageHeader
        back={{ to: "/transactions", label: "Transactions" }}
        title="New transaction"
        description="Opening a transaction builds its six-milestone timeline from the two dates."
      />

      {showSummary && (
        <div role="alert" tabIndex={-1} ref={summaryRef} className={`${noticeClass("danger")} mb-5 focus:outline-none`}>
          {formError && <p className={problems.length > 0 ? "mb-2" : ""}>{formError}</p>}
          {problems.length > 0 && (
            <>
              <p className="font-semibold">
                Fix {problems.length} {problems.length === 1 ? "problem" : "problems"} to create the transaction
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {problems.map((p) => (
                  <li key={`${p.field}:${p.message}`}>
                    <a href={`#${fieldId(p.field)}`} className="text-danger-700 underline">
                      {fieldLabel(p.field)}: {p.message}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <section aria-labelledby="property-heading">
            <h2 id="property-heading" className="mb-4 text-lg font-semibold">
              Property
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor={fieldId("propertyAddress")} className={labelClass}>
                  Property address
                </label>
                <input
                  {...register("propertyAddress")}
                  {...describedBy("propertyAddress")}
                  className={inputClass(!!errorFor("propertyAddress"))}
                  maxLength={200}
                  autoComplete="street-address"
                />
                {errorText("propertyAddress")}
              </div>
              <div>
                <label htmlFor={fieldId("office")} className={labelClass}>
                  Office
                </label>
                <input {...register("office")} {...describedBy("office")} className={inputClass(!!errorFor("office"))} maxLength={100} />
                {errorText("office")}
              </div>
              <div className="hidden sm:block" />
              <div>
                <label htmlFor={fieldId("acceptedDate")} className={labelClass}>
                  Offer accepted
                </label>
                <input
                  type="date"
                  {...register("acceptedDate")}
                  {...describedBy("acceptedDate")}
                  className={inputClass(!!errorFor("acceptedDate"))}
                />
                {errorText("acceptedDate")}
              </div>
              <div>
                <label htmlFor={fieldId("closingDate")} className={labelClass}>
                  Closing date
                </label>
                <input
                  type="date"
                  {...register("closingDate")}
                  {...describedBy("closingDate", "closing-hint")}
                  className={inputClass(!!errorFor("closingDate"))}
                />
                <p id="closing-hint" className={hintClass}>
                  At least 14 days after the offer is accepted.
                </p>
                {errorText("closingDate")}
              </div>
            </div>
          </section>
        </Card>

        <Card className="mb-5">
          <section aria-labelledby="parties-heading" id={fieldId("parties")} tabIndex={-1} className="focus:outline-none">
            <h2 id="parties-heading" className="text-lg font-semibold">
              Parties
            </h2>
            <p className={`${hintClass} mb-4`}>A buyer and a seller are required. Email and organization are optional.</p>
            {errorText("parties")}
            <div className="flex flex-col gap-4">
              {parties.fields.map((party, i) => (
                <fieldset key={party.id} className="rounded-md border border-line p-4">
                  <legend className="px-1 text-sm font-semibold">Party {i + 1}</legend>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {PARTY_FIELDS.map((name) => {
                      const field = `parties.${i}.${name}` as const;
                      const label = name[0]!.toUpperCase() + name.slice(1);
                      return (
                        <div key={name}>
                          <label htmlFor={fieldId(field)} className={labelClass}>
                            <span className="sr-only">Party {i + 1}</span> {label}
                          </label>
                          {name === "role" ? (
                            <select {...register(field)} {...describedBy(field)} className={inputClass(!!errorFor(field))}>
                              {Object.entries(PARTY_ROLES).map(([value, text]) => (
                                <option key={value} value={value}>
                                  {text}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <input
                              {...register(field)}
                              {...describedBy(field)}
                              type={name === "email" ? "email" : "text"}
                              autoComplete={name === "organization" ? "organization" : "off"}
                              className={inputClass(!!errorFor(field))}
                            />
                          )}
                          {errorText(field)}
                        </div>
                      );
                    })}
                  </div>
                  {i >= 2 && (
                    <Button variant="ghost" size="sm" className="mt-3" onClick={() => parties.remove(i)}>
                      Remove <span className="sr-only">party {i + 1}</span>
                    </Button>
                  )}
                </fieldset>
              ))}
            </div>
            <Button
              size="sm"
              className="mt-4"
              onClick={() => parties.append(blankParty("buyer_agent"))}
              disabled={parties.fields.length >= MAX_PARTIES}
            >
              Add party
            </Button>
          </section>
        </Card>

        <div className="flex justify-end gap-2">
          <ButtonLink to="/transactions" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Creating…" : "Create transaction"}
          </Button>
        </div>
      </form>
    </>
  );
}
