# ADR-009: Audit trail through a transactional outbox

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

The requirements doc asks for a persisted audit trail of who did what (demo step 18), owned by
Compliance & Documents (compliance-node). The changes happen in other services' databases:
transaction-go, backoffice-go, property-go, partner-python and commission-node.
Calling compliance-node in the same request as a change would either lose events (the change commits,
the call fails) or make every change depend on compliance-node being up. The doc lists event streaming
as a "Future Kafka Extension"; the stack has no message broker.

## Decision

- **A transactional outbox in each service that changes data.** The service records the change's audit
  event with `audit.Record` (Go kit), `record` (Python kit) or `recordEvent` (Node kit) in the same database
  transaction, into its own `audit_outbox` table. If the change commits, so does its event; if it rolls back, the event goes
  with it.
- **A relay.** `audit.Relay` (Go kit), `Relay` (Python kit) or `AuditRelay` (Node kit) reads up to 100 unsent rows every second
  with `FOR UPDATE SKIP LOCKED`, so replicas never send the same row, sends them with
  `ComplianceService.recordAuditEvents`, and deletes them once stored. A full batch is followed at once
  by the next. Failures back off from 1 s to 30 s with jitter. If compliance-node rejects a batch as
  invalid, the relay sends it one event at a time; rejected events get `failed_at` and `error`, are
  logged at error level, and are never sent again.
- **Stored once.** compliance-node inserts each batch in one transaction with
  `ON CONFLICT (event_id) DO NOTHING`: delivery is at least once, each event is stored once.
- **Refused up front.** Senders retry every failure except "invalid", so compliance-node must call an event
  invalid when Postgres could never store it (a NUL character, or a resource id over 200 characters). Otherwise one such
  event, which anyone can cause by a failed sign-in, would hold up every event behind it. The gateway drops a
  refused event and logs it. A long request id is stored, not refused: the caller picks it.
- **Events only the gateway sees.** Sign-ins, refreshes, sign-outs, refused requests and failed changes
  change no data, so no service sees them. The gateway sends them directly through a bounded in-memory
  queue (1,000 events, the oldest dropped first, the relay's pauses) and flushes it for up to 5 s at
  shutdown. These are the only audit events that can be lost; every loss is logged at error level with
  the event and counted in `audit_queue_dropped_total`.
- **Append-only.** compliance-node's migration revokes UPDATE, DELETE and TRUNCATE on `audit_events`
  from its own role and adds triggers that refuse them even for the table's owner. There is no hash
  chain yet.
- **Reading.** `listAuditEvents`, behind the gateway's `GET /transactions/:id/activity` (anyone who can
  read the transaction; the gateway loads it first, so scope applies) and `GET /audit` (the new
  `audit:read` permission: compliance, managing broker, admin).

## Consequences

- A change and its audit event commit together, and compliance-node can be down without blocking
  changes or readiness. The trail lags by about a second.
- Every service that changes data needs the outbox table and the relay. The Go, Python and
  Node.js kits have them. compliance-node's own changes insert into `audit_events` directly, in the same
  transaction.
- The outbox is the usual first step towards Kafka: the relay would publish to a topic instead of
  calling Thrift.
- The gateway's own events can be lost in a crash. That is acceptable for sign-in and refusal records,
  and every loss shows in logs and metrics.
- Operators watch `audit_outbox_pending`, `audit_outbox_failed`, `audit_relay_errors_total` and
  `audit_queue_dropped_total` (Grafana's "Audit trail" row; runbook "Audit trail").
