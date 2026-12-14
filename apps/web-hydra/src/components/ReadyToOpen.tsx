import { api } from "../api";
import { addressLine, formatDate, formatDollars } from "../format";
import { useLoad } from "../useLoad";
import { Button, ButtonLink, Card, hintClass, noticeClass } from "./ui";

/** Demo step 7: accepted offers that have no transaction yet, most recently accepted first. */
export function ReadyToOpen() {
  const { data, error, reload } = useLoad("ready-to-open", api.readyToOpen);

  if (error !== undefined) {
    return (
      <Card className="mb-5">
        <section aria-labelledby="ready-heading">
          <h2 id="ready-heading" className="text-lg font-semibold">
            Ready to open
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <p className={noticeClass("warning")}>Ready to open isn't available right now.</p>
            <Button size="sm" onClick={reload}>
              Retry
            </Button>
          </div>
        </section>
      </Card>
    );
  }
  if (!data || data.items.length === 0) return null;

  return (
    <Card className="mb-5">
      <section aria-labelledby="ready-heading">
        <h2 id="ready-heading" className="text-lg font-semibold">
          Ready to open
        </h2>
        <p className={hintClass}>Accepted offers that have no transaction yet.</p>
        <ul className="mt-2 divide-y divide-line">
          {data.items.map(({ offer, listing }) => {
            const address = addressLine(listing.property);
            return (
              <li key={offer.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-semibold">{address}</p>
                  <p className="text-muted">{`${offer.buyer.name} · ${formatDollars(offer.amount)} · accepted ${formatDate(offer.decidedAt)}`}</p>
                </div>
                <ButtonLink to={`/offers/${offer.id}/open`} size="sm" variant="primary" aria-label={`Open transaction for ${address}`}>
                  Open transaction
                </ButtonLink>
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
  );
}
