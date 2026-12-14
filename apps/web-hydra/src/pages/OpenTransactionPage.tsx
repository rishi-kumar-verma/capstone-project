import { zodResolver } from "@hookform/resolvers/zod";
import { CreateFromOfferRequest, type CreateFromOfferInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router";
import { api, ApiError, errorMessage, type OfferWithListing } from "../api";
import { applyServerErrors, ErrorSummary, Field, flattenErrors } from "../components/form";
import { Button, ButtonLink, Card, EmptyState, noticeClass, PageHeader } from "../components/ui";
import { addressLine, formatDate } from "../format";
import { useLoad } from "../useLoad";

/** Every transaction closes at least this many days after the offer was accepted. */
const MIN_DAYS = 14;
const LABELS: Record<string, string> = { closingDate: "Closing date" };

/** "2027-01-05" + 14 -> "2027-01-19" (calendar days, UTC). */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Demo step 7: the coordinator opens the transaction from an accepted offer, choosing only the closing date. */
export function OpenTransactionPage() {
  const { id = "" } = useParams();
  const { data, error } = useLoad(id, () => api.offer(id));

  if (!data && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Offer not found">
        <ButtonLink to="/transactions">Back to transactions</ButtonLink>
      </EmptyState>
    );
  }
  if (!data) {
    return error !== undefined ? (
      <p role="alert" className={noticeClass("danger")}>{`Couldn't load the offer: ${errorMessage(error)}`}</p>
    ) : (
      <p className="text-muted">Loading offer…</p>
    );
  }
  if (data.offer.status !== "accepted" || !data.offer.decidedAt) {
    return (
      <EmptyState title="Not ready to open">
        <p>Only an accepted offer can become a transaction.</p>
        <ButtonLink to={`/listings/${data.listing.id}`}>Go to the listing</ButtonLink>
      </EmptyState>
    );
  }
  return <OpenForm found={data} acceptedOn={data.offer.decidedAt.slice(0, 10)} />;
}

const dt = "text-muted";
const row = "flex flex-wrap gap-x-2";

function OpenForm({ found, acceptedOn }: { found: OfferWithListing; acceptedOn: string }) {
  const { offer, listing } = found;
  const navigate = useNavigate();
  // One key per form: a retried submit opens one transaction.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string>();
  const [focusKey, setFocusKey] = useState(0);
  const earliest = addDays(acceptedOn, MIN_DAYS);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateFromOfferInput, unknown, CreateFromOfferRequest>({
    resolver: zodResolver(CreateFromOfferRequest),
    shouldFocusError: false,
    defaultValues: { offerId: offer.id, closingDate: "" },
  });
  const problems = flattenErrors(errors);

  const onValid = async (values: CreateFromOfferRequest) => {
    setFormError(undefined);
    if (values.closingDate < earliest) {
      setError("closingDate", { type: "min", message: `Choose a date on or after ${formatDate(earliest)}.` });
      setFocusKey((n) => n + 1);
      return;
    }
    try {
      const transaction = await api.openTransaction(values, idempotencyKey);
      navigate(`/transactions/${transaction.id}`);
    } catch (err) {
      setFormError(applyServerErrors(err, ["closingDate"], setError));
      setFocusKey((n) => n + 1);
    }
  };
  const onInvalid = () => {
    setFormError(undefined);
    setFocusKey((n) => n + 1);
  };

  const party = (p: { name: string; email?: string }) => (p.email ? `${p.name} · ${p.email}` : p.name);

  return (
    <>
      <PageHeader
        back={{ to: "/transactions", label: "Transactions" }}
        title="Open transaction"
        description="The transaction copies the offer's facts and gets the usual six milestones."
      />
      <ErrorSummary problems={problems} formError={formError} labels={LABELS} action="open the transaction" focusKey={focusKey} />

      <Card className="mb-5">
        <section aria-labelledby="offer-heading">
          <h2 id="offer-heading" className="mb-3 text-lg font-semibold">
            From the accepted offer
          </h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className={row}>
              <dt className={dt}>Property</dt>
              <dd>{addressLine(listing.property)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Office</dt>
              <dd>{listing.agent.office}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Offer accepted</dt>
              <dd>{formatDate(acceptedOn)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Buyer</dt>
              <dd>{party(offer.buyer)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Seller</dt>
              <dd>{party(listing.seller)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Listing agent</dt>
              <dd>{party(listing.agent)}</dd>
            </div>
          </dl>
        </section>
      </Card>

      <form onSubmit={handleSubmit(onValid, onInvalid)} noValidate>
        <Card className="mb-5">
          <Field
            field="closingDate"
            label="Closing date"
            error={problems.find((p) => p.field === "closingDate")?.message}
            hint={`At least ${MIN_DAYS} days after acceptance: ${formatDate(earliest)} or later.`}
            className="max-w-xs"
          >
            {(control) => <input {...register("closingDate")} {...control} type="date" min={earliest} />}
          </Field>
        </Card>
        <div className="flex justify-end gap-2">
          <ButtonLink to="/transactions" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? "Opening…" : "Open transaction"}
          </Button>
        </div>
      </form>
    </>
  );
}
