import { zodResolver } from "@hookform/resolvers/zod";
import { RecordOfferRequest, type RecordOfferInput } from "@brokerflow/api-contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useParams } from "react-router";
import { api, ApiError, errorMessage, type Listing, type Offer } from "../api";
import { applyServerErrors, Field, flattenErrors } from "../components/form";
import { ReasonForm } from "../components/ReasonForm";
import { StatusChip } from "../components/StatusChip";
import { Button, ButtonLink, Card, EmptyState, hintClass, noticeClass, PageHeader } from "../components/ui";
import { addressLine, formatDate, formatDollars, plural, PROPERTY_TYPES } from "../format";
import { useSession } from "../store/session";
import { useLoad } from "../useLoad";

const ACCEPTED_NOTICE = "Offer accepted. The listing is under contract; a coordinator can now open the transaction.";
const dt = "text-muted";
const row = "flex flex-wrap gap-x-2";

/** "Single family · 3 bedrooms · 2.5 bathrooms · 1,850 sq ft", leaving out what is not known. */
function facts(listing: Listing): string {
  const p = listing.property;
  return [
    PROPERTY_TYPES[p.type] ?? p.type,
    p.bedrooms !== undefined ? plural(p.bedrooms, "bedroom") : undefined,
    p.bathrooms !== undefined ? plural(p.bathrooms, "bathroom") : undefined,
    p.squareFeet !== undefined ? `${p.squareFeet.toLocaleString("en-US")} sq ft` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Demo steps 4-6: publish the listing, record offers, accept one. */
export function ListingPage() {
  const { id = "" } = useParams();
  const { data: listing, error, replace } = useLoad(id, () => api.listing(id));
  const canWrite = useSession((s) => s.permissions["listing:write"] !== undefined);
  const [notice, setNotice] = useState<string>();

  if (!listing && error instanceof ApiError && error.status === 404) {
    return (
      <EmptyState title="Listing not found">
        <ButtonLink to="/listings">Back to listings</ButtonLink>
      </EmptyState>
    );
  }
  if (!listing) {
    return error !== undefined ? (
      <p role="alert" className={noticeClass("danger")}>{`Couldn't load the listing: ${errorMessage(error)}`}</p>
    ) : (
      <p className="text-muted">Loading listing…</p>
    );
  }

  const change = (next: Listing, message?: string) => {
    replace(next);
    setNotice(message);
  };

  return (
    <>
      <PageHeader
        back={{ to: "/listings", label: "Listings" }}
        title={addressLine(listing.property)}
        actions={<StatusChip status={listing.status} />}
      />
      {notice && (
        <p role="status" className={`${noticeClass("success")} mb-5`}>
          {notice}
        </p>
      )}

      <Card className="mb-5">
        <section aria-labelledby="listing-heading">
          <h2 id="listing-heading" className="mb-3 text-lg font-semibold">
            Listing
          </h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div className={row}>
              <dt className={dt}>Property</dt>
              <dd>{facts(listing)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Asking price</dt>
              <dd>{formatDollars(listing.listPrice)}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Seller</dt>
              <dd>{listing.seller.name}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Listing agent</dt>
              <dd>{`${listing.agent.name} · ${listing.agent.office}`}</dd>
            </div>
            <div className={row}>
              <dt className={dt}>Registered</dt>
              <dd>{formatDate(listing.createdAt)}</dd>
            </div>
            {listing.publishedAt && (
              <div className={row}>
                <dt className={dt}>Published</dt>
                <dd>{formatDate(listing.publishedAt)}</dd>
              </div>
            )}
          </dl>
          {listing.status === "draft" && canWrite && <Publish listing={listing} onPublished={(next) => change(next)} />}
        </section>
      </Card>

      <Card>
        <section aria-labelledby="offers-heading">
          <h2 id="offers-heading" className="mb-3 text-lg font-semibold">
            Offers
          </h2>
          {listing.status === "active" && canWrite && <RecordOffer listingId={listing.id} onRecorded={(next) => change(next)} />}
          {listing.offers.length === 0 ? (
            <p className="text-sm text-muted">
              {listing.status === "draft" ? "Offers can be recorded once the listing is published." : "No offers yet."}
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {listing.offers.map((offer) => (
                <OfferRow
                  key={offer.id}
                  offer={offer}
                  canDecide={canWrite && listing.status === "active" && offer.status === "received"}
                  onChange={change}
                />
              ))}
            </ul>
          )}
        </section>
      </Card>
    </>
  );
}

function Publish({ listing, onPublished }: { listing: Listing; onPublished: (listing: Listing) => void }) {
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  async function publish() {
    setPending(true);
    setRefusal(undefined);
    try {
      onPublished(await api.publishListing(listing.id));
    } catch (err) {
      setRefusal(errorMessage(err));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-4">
      <Button variant="primary" disabled={pending} onClick={() => void publish()}>
        {pending ? "Publishing…" : "Publish"}
      </Button>
      <p className={hintClass}>Publishing needs the listing agent's license to be verified and unexpired.</p>
      {refusal && (
        <p role="alert" className={`${noticeClass("danger")} mt-3`}>
          {`Can't publish: ${refusal}`}
        </p>
      )}
    </div>
  );
}

const OFFER_FIELDS = ["buyerName", "buyerEmail", "amount"];

function RecordOffer({ listingId, onRecorded }: { listingId: string; onRecorded: (listing: Listing) => void }) {
  const [formError, setFormError] = useState<string>();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<RecordOfferInput, unknown, RecordOfferRequest>({
    resolver: zodResolver(RecordOfferRequest),
    defaultValues: { buyerName: "", buyerEmail: "" },
  });
  const problems = flattenErrors(errors);
  const errorFor = (field: string) => problems.find((p) => p.field === field)?.message;

  const onValid = async (values: RecordOfferRequest) => {
    setFormError(undefined);
    try {
      onRecorded(await api.recordOffer(listingId, values));
      reset();
    } catch (err) {
      setFormError(applyServerErrors(err, OFFER_FIELDS, setError));
    }
  };

  return (
    <form onSubmit={handleSubmit(onValid)} noValidate className="mb-4 rounded-md border border-line bg-canvas p-3" aria-label="Record an offer">
      {formError && (
        <p role="alert" className={`${noticeClass("danger")} mb-3`}>
          {formError}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field field="buyerName" label="Buyer name" error={errorFor("buyerName")}>
          {(control) => <input {...register("buyerName")} {...control} maxLength={100} />}
        </Field>
        <Field field="buyerEmail" label="Buyer email" error={errorFor("buyerEmail")} hint="Optional.">
          {(control) => <input {...register("buyerEmail")} {...control} type="email" />}
        </Field>
        <Field field="amount" label="Amount (USD)" error={errorFor("amount")}>
          {(control) => <input {...register("amount", { valueAsNumber: true })} {...control} type="number" min={1} step={1} />}
        </Field>
      </div>
      <Button type="submit" size="sm" variant="primary" className="mt-3" disabled={isSubmitting}>
        {isSubmitting ? "Saving…" : "Record offer"}
      </Button>
    </form>
  );
}

interface OfferRowProps {
  offer: Offer;
  canDecide: boolean;
  onChange: (listing: Listing, notice?: string) => void;
}

function OfferRow({ offer, canDecide, onChange }: OfferRowProps) {
  const [rejecting, setRejecting] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();

  async function decide(change: () => Promise<Listing>, notice?: string) {
    setPending(true);
    setFailure(undefined);
    try {
      onChange(await change(), notice);
      setRejecting(false);
    } catch (err) {
      setFailure(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  // The visible word starts the accessible name, which says whose offer it is (WCAG 2.5.3, label in name).
  const whose = `${offer.buyer.name}'s offer`;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="text-sm">
          <p className="font-semibold">
            {offer.buyer.name}
            {offer.buyer.email && <span className="font-normal text-muted">{` · ${offer.buyer.email}`}</span>}
          </p>
          <p>{`${formatDollars(offer.amount)} · received ${formatDate(offer.receivedAt)}`}</p>
          {offer.decisionReason && <p className="text-muted">{`Reason: ${offer.decisionReason}`}</p>}
        </div>
        <StatusChip status={offer.status} />
      </div>
      {failure && (
        <p role="alert" className={`${noticeClass("danger")} mt-2`}>
          {failure}
        </p>
      )}
      {canDecide && !rejecting && (
        <div className="mt-2 flex gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={pending}
            aria-label={`Accept ${whose}`}
            onClick={() => void decide(() => api.acceptOffer(offer.id), ACCEPTED_NOTICE)}
          >
            Accept
          </Button>
          <Button size="sm" disabled={pending} aria-label={`Reject ${whose}`} onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
      {rejecting && (
        <ReasonForm
          label="Reason"
          submitLabel="Reject offer"
          pending={pending}
          onSubmit={(reason) => void decide(() => api.rejectOffer(offer.id, reason || undefined))}
          onCancel={() => setRejecting(false)}
        />
      )}
    </li>
  );
}
