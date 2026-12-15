# ADR-010: Agents, listings and reads between services

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Demo steps 1–7 of the requirements doc take an agent from onboarding to an open transaction:

1. The office manager onboards the agent with their license.
2. The managing broker verifies or rejects the license.
3. The agent registers a property.
4. The agent publishes the listing.
5. Offers are recorded on it.
6. One offer is accepted.
7. The coordinator opens the transaction.

The facts live in three services: agents and licenses in backoffice-go, listings and offers in property-go, transactions in transaction-go. Two steps need another service's facts at the moment they happen:

- Publishing needs to know that the listing agent's license is verified and unexpired.
- Opening the transaction needs the accepted offer, its listing and its parties.

The demo users (ADR-004) are sign-ins held by the gateway, not agent records.

## Decision

- **Agents are records, linked to sign-ins by email.**
  - backoffice-go owns agents, offices and licenses. One license per agent, unique per state and number.
  - An agent signs in with the email on their record. `GET /agents/me` finds that record with `findAgentByEmail`.
  - Riley, the demo agent, has no record until the office manager onboards them.
- **Separation of duties.**
  - Onboarding and correcting a license need `agent:onboard` (office manager).
  - Verifying or rejecting a license needs `license:verify` (managing broker).
  - No role has both. Admin stays read-only.
  - A rejected license keeps its reason. Correcting it makes it Pending again, for the broker to decide.
- **Listings copy what they show.**
  - At registration, property-go copies the agent's name, email and office from backoffice-go, so reading a listing calls nothing else.
  - An agent's own scope is the listing's agent email.
- **Synchronous reads over Thrift, at the moment of the decision.**
  - property-go's `publishListing` calls backoffice-go's `findAgentByEmail` before its database transaction opens. It refuses with `common.Conflict` and the reason, such as "Riley Agent's license is not verified."
  - transaction-go's `createTransactionFromOffer` calls property-go's `getOffer` the same way. It refuses with Conflict unless the offer is accepted.
  - Each caller has a 2-second timeout. When the other service cannot be reached, it throws the new `common.Unavailable { message, dependency }`. The gateway answers that with 503 `service_unavailable`: "Can't reach property-go right now. Try again."
- **One transaction per offer.**
  - `transactions.offer_id` is unique. A second request for the same offer returns the existing transaction: 201 when created, 200 when it was already open.
  - The REST call also takes an `Idempotency-Key` (ADR-005).
  - The transaction copies the offer's facts:
    - the one-line address;
    - the agent's office;
    - the acceptance day (UTC) as the accepted date;
    - buyer, seller and listing agent as its parties.
  - The coordinator chooses only the closing date, at least 14 days after acceptance.
- **Ready to open is composed by the gateway.** It takes property-go's 100 most recently accepted offers (`listAcceptedOffers`), asks transaction-go which already have a transaction (`transactionsForOffers`), and lists the rest.
- **Money.** Thrift carries cents (`Money.amountMinor`, i64); REST carries whole dollars up to 100,000,000. The gateway converts.
- **Audit.** backoffice-go and property-go record their changes through the same outbox and relay as transaction-go (ADR-009).

## Consequences

- Publishing needs backoffice-go to be up, and opening a transaction needs property-go. Each refuses cleanly, naming the missing service; nothing is half done. Reads of listings and transactions need neither.
- The check happens once, at publishing. A license that expires or is rejected later does not unpublish a listing. Renaming an agent would leave older listings with the old name; nothing renames agents yet.
- The read between services is a request, not an event. With Kafka (the requirements doc's "Future Kafka Extension"), property-go could keep its own copy of license states from backoffice-go's events instead of asking.
- Ready to open is not paged. Accepted offers beyond the newest 100 wait until newer ones are opened.
