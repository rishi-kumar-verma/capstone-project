# ADR-005: Idempotency, retries and timeouts

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

A double-clicked button, a browser retry or a proxy timeout can send the same "open transaction"
request twice. Calls between services can hang. Retrying blindly can create duplicates.

## Decision

- **Idempotency keys on creates.**
  - Clients send `Idempotency-Key` (the web app generates one per form); 100 characters at most.
  - The gateway passes it as `RequestContext.requestId`.
  - `transaction-go` stores it with the transaction (unique). A replay returns the original
    transaction instead of creating another.
  - A replayed key outside the caller's scope is a conflict, not a disclosure.
- **Retries only where safe.**
  - The web server retries a gateway call once, after refreshing an expired access token.
  - Nothing retries non-idempotent calls automatically; creates are safe to retry by the client
    because of the key.
- **Timeouts everywhere.**
  - Gateway → service calls time out after `SERVICE_TIMEOUT_MS` (5 s); health checks after 2 s.
  - Calls that carry a document get longer (ADR-011): web server → gateway `GATEWAY_FILE_TIMEOUT_MS` (30 s, against
    10 s for the rest), gateway → compliance-node `SERVICE_FILE_TIMEOUT_MS` (25 s), compliance-node → MinIO 15 s.
    On an upload each hop waits longer than the one behind it, so the answer names what really failed. A download is
    the exception: the gateway first loads the transaction (up to 5 s) and then the file (up to 25 s), together as long
    as the web server waits. If both run to their limits, the answer may name the gateway instead.
  - Each service waits at most 60 s for Postgres at startup.
  - The object-store check times out after 3 s.
  - A timeout is reported as unavailable, never as success.

## Alternatives considered

- **Exactly-once via a message queue.** Stronger guarantees for multi-step workflows, but heavier
  than the request/response flows phase 1 needs; revisit for payouts.
- **Automatic retries with backoff in the Thrift client.** Helpful for reads, risky for writes; the
  explicit key makes write retries a client decision.
- **Server-generated keys.** Cannot deduplicate a request whose response was lost.

## Consequences

- Creating twice with the same key yields one transaction (covered by unit and integration tests).
- Callers see a clear 503/504-style failure instead of hanging requests.
- New write operations need the same treatment: a key in `RequestContext.requestId`, stored with
  the record.
