import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, ApiError, errorMessage, type CreateTransactionInput, type FieldError } from "../api";
import { PARTY_ROLES } from "../format";

interface PartyDraft {
  key: number;
  role: string;
  name: string;
  email: string;
  organization: string;
}

const FIELD_LABELS: Record<string, string> = {
  propertyAddress: "Property address",
  office: "Office",
  acceptedDate: "Offer accepted",
  closingDate: "Closing date",
  parties: "Parties",
};

/** "parties[0].email" -> "f-parties-0-email" */
function fieldId(field: string): string {
  return `f-${field.replace(/[[\].]+/g, "-").replace(/-$/, "")}`;
}

function fieldLabel(field: string): string {
  const match = /^parties\[(\d+)\]\.(\w+)$/.exec(field);
  if (match) return `Party ${Number(match[1]) + 1} ${match[2]}`;
  return FIELD_LABELS[field] ?? field;
}

let nextKey = 0;
const newParty = (role: string): PartyDraft => ({ key: nextKey++, role, name: "", email: "", organization: "" });

export function NewTransactionPage() {
  const navigate = useNavigate();
  // One key per form: a retried submit (e.g. after a timeout) cannot create the transaction twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState({ propertyAddress: "", office: "", acceptedDate: "", closingDate: "" });
  const [parties, setParties] = useState<PartyDraft[]>(() => [newParty("buyer"), newParty("seller")]);
  const [fieldErrors, setFieldErrors] = useState<FieldError[]>([]);
  const [formError, setFormError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (fieldErrors.length > 0 || formError) summaryRef.current?.focus();
  }, [fieldErrors, formError]);

  const errorFor = (field: string) => fieldErrors.find((e) => e.field === field)?.message;

  function inputProps(field: string, hintId?: string) {
    const error = errorFor(field);
    const describedBy = [hintId, error ? `${fieldId(field)}-error` : undefined].filter(Boolean).join(" ");
    return {
      id: fieldId(field),
      "aria-invalid": error ? true : undefined,
      "aria-describedby": describedBy || undefined,
    };
  }

  const errorText = (field: string) => {
    const error = errorFor(field);
    return error ? (
      <p id={`${fieldId(field)}-error`} className="field__error">
        {error}
      </p>
    ) : null;
  };

  function updateParty(key: number, patch: Partial<PartyDraft>) {
    setParties((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFieldErrors([]);
    setFormError(undefined);
    try {
      const transaction = await api.createTransaction(
        {
          ...values,
          propertyAddress: values.propertyAddress.trim(),
          office: values.office.trim(),
          parties: parties.map((p) => ({
            role: p.role as CreateTransactionInput["parties"][number]["role"],
            name: p.name.trim(),
            email: p.email.trim() || undefined,
            organization: p.organization.trim() || undefined,
          })),
        },
        idempotencyKey,
      );
      navigate(`/transactions/${transaction.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.fields.length > 0) setFieldErrors(err.fields);
      else setFormError(errorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="page__header">
        <div>
          <p className="crumbs">
            <Link to="/transactions">Transactions</Link>
          </p>
          <h1>New transaction</h1>
          <p className="muted">Opening a transaction builds its six-milestone timeline from the two dates.</p>
        </div>
      </div>

      {(fieldErrors.length > 0 || formError) && (
        <div role="alert" tabIndex={-1} ref={summaryRef} className="notice notice--error">
          {formError ? (
            <p>{formError}</p>
          ) : (
            <>
              <p>
                <strong>
                  Fix {fieldErrors.length} {fieldErrors.length === 1 ? "problem" : "problems"} to create the transaction
                </strong>
              </p>
              <ul>
                {fieldErrors.map((e) => (
                  <li key={`${e.field}:${e.message}`}>
                    <a href={`#${fieldId(e.field)}`}>
                      {fieldLabel(e.field)}: {e.message}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <form className="card form" onSubmit={onSubmit} noValidate>
        <section className="form__section" aria-labelledby="property-heading">
          <h2 id="property-heading">Property</h2>
          <div className="grid grid--2">
            <div className="field">
              <label htmlFor={fieldId("propertyAddress")}>Property address</label>
              <input
                {...inputProps("propertyAddress")}
                value={values.propertyAddress}
                maxLength={200}
                autoComplete="street-address"
                required
                onChange={(e) => setValues({ ...values, propertyAddress: e.target.value })}
              />
              {errorText("propertyAddress")}
            </div>
            <div className="field">
              <label htmlFor={fieldId("office")}>Office</label>
              <input
                {...inputProps("office")}
                value={values.office}
                required
                onChange={(e) => setValues({ ...values, office: e.target.value })}
              />
              {errorText("office")}
            </div>
            <div className="field">
              <label htmlFor={fieldId("acceptedDate")}>Offer accepted</label>
              <input
                {...inputProps("acceptedDate")}
                type="date"
                value={values.acceptedDate}
                required
                onChange={(e) => setValues({ ...values, acceptedDate: e.target.value })}
              />
              {errorText("acceptedDate")}
            </div>
            <div className="field">
              <label htmlFor={fieldId("closingDate")}>Closing date</label>
              <input
                {...inputProps("closingDate", "closing-hint")}
                type="date"
                value={values.closingDate}
                required
                onChange={(e) => setValues({ ...values, closingDate: e.target.value })}
              />
              <p id="closing-hint" className="field__hint">
                At least 14 days after the offer is accepted.
              </p>
              {errorText("closingDate")}
            </div>
          </div>
        </section>

        <section className="form__section" aria-labelledby="parties-heading" id={fieldId("parties")} tabIndex={-1}>
          <h2 id="parties-heading">Parties</h2>
          <p className="field__hint">A buyer and a seller are required. Email is optional.</p>
          {errorText("parties")}
          {parties.map((p, i) => (
            <fieldset key={p.key} className="party">
              <legend>Party {i + 1}</legend>
              <div className="party__grid">
                <div className="field">
                  <label htmlFor={fieldId(`parties[${i}].role`)}>
                    <span className="sr-only">Party {i + 1}</span> Role
                  </label>
                  <select
                    {...inputProps(`parties[${i}].role`)}
                    value={p.role}
                    onChange={(e) => updateParty(p.key, { role: e.target.value })}
                  >
                    {Object.entries(PARTY_ROLES).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor={fieldId(`parties[${i}].name`)}>
                    <span className="sr-only">Party {i + 1}</span> Name
                  </label>
                  <input
                    {...inputProps(`parties[${i}].name`)}
                    value={p.name}
                    required
                    autoComplete="off"
                    onChange={(e) => updateParty(p.key, { name: e.target.value })}
                  />
                  {errorText(`parties[${i}].name`)}
                </div>
                <div className="field">
                  <label htmlFor={fieldId(`parties[${i}].email`)}>
                    <span className="sr-only">Party {i + 1}</span> Email
                  </label>
                  <input
                    {...inputProps(`parties[${i}].email`)}
                    type="email"
                    value={p.email}
                    autoComplete="off"
                    onChange={(e) => updateParty(p.key, { email: e.target.value })}
                  />
                  {errorText(`parties[${i}].email`)}
                </div>
                <div className="field">
                  <label htmlFor={fieldId(`parties[${i}].organization`)}>
                    <span className="sr-only">Party {i + 1}</span> Organization
                  </label>
                  <input
                    {...inputProps(`parties[${i}].organization`)}
                    value={p.organization}
                    autoComplete="organization"
                    onChange={(e) => updateParty(p.key, { organization: e.target.value })}
                  />
                </div>
              </div>
              {i >= 2 && (
                <button
                  type="button"
                  className="btn btn--ghost btn--small"
                  onClick={() => setParties((list) => list.filter((x) => x.key !== p.key))}
                >
                  Remove <span className="sr-only">party {i + 1}</span>
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="btn btn--secondary btn--small"
            onClick={() => setParties((list) => [...list, newParty("buyer_agent")])}
            disabled={parties.length >= 8}
          >
            Add party
          </button>
        </section>

        <div className="form__footer">
          <Link to="/transactions" className="btn btn--ghost">
            Cancel
          </Link>
          <button type="submit" className="btn btn--primary" disabled={submitting}>
            {submitting ? "Creating…" : "Create transaction"}
          </button>
        </div>
      </form>
    </>
  );
}
