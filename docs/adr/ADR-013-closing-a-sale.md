# ADR-013: Closing a sale

- **Status:** Accepted
- **Date:** 2026-12-21

## Context

A sale closes when its Closing milestone is completed. By then the documents must be approved and the outside
partners must have finished their work, and the property must stop showing as under contract. transaction-go owns the
milestones, but the other facts live elsewhere: the compliance file in compliance-node, the partner tasks in
partner-python and the listing in property-go.

## Decision

- **transaction-go asks at that moment.** Completing Closing needs three things:
  - the other five milestones done;
  - the compliance file approved (compliance-node);
  - every partner task done (partner-python). A sale without partner tasks can close.
- **A refusal says what is missing,** such as "Closing needs the compliance file approved and 1 partner task done:
  Title search (Lone Star Title)." When property-go refuses to mark the listing sold, the refusal starts with "The
  listing can't be marked sold:" and gives property-go's reason.
- **Anyone who can read the transaction can see the same facts.** `GET /transactions/{id}/closing-readiness` feeds
  "Ready to close" on the transaction page. It is only a view: completing Closing checks again.
- **Sold first, then closed.**
  - transaction-go asks property-go to mark the listing sold, and only then commits the closed sale.
  - Marking a sold listing again changes nothing. If the commit fails, the user completes Closing again and it goes
    through.
  - A transaction typed in without a listing skips this step.
- **A close that wasn't checked is refused.** transaction-go first reads the sale without a lock. If another
  milestone was open then, it runs no checks. If that milestone is done by the time of the commit, Closing is refused
  with "The transaction changed while it was being closed. Try again." Otherwise a sale could close with nothing
  checked and its listing not sold. Trying again runs the checks.
- **A service that doesn't answer stops the close.** Each call has 2 seconds, as in ADR-010. The user reads which
  service can't be reached, and the sale stays open.
- **Partner tasks are assigned on active transactions only.** partner-python asks transaction-go before it saves one.

## Alternatives considered

- **Events.** Each service would announce its changes and transaction-go would keep a copy. There is no message
  broker, and a copy can be out of date at the one moment it matters.
- **Each service pushes its state to transaction-go.** The same stale copy, and every service would have to know who
  needs it.
- **Closed first, then sold.** If property-go didn't answer, the sale would be closed with its listing still under
  contract, and nobody would try again.

## Consequences

- Closing needs compliance-node and partner-python to be up, and property-go when there is a listing. The other
  milestones need none of them.
- If the commit fails after the listing is marked sold, the listing shows Sold while the sale is still open, until
  Closing is completed again.
- A task assigned in the moment between the check and the commit is accepted, so a closed sale can have an open task.
  It can still be updated and finished.
