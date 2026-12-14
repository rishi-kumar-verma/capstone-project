# BrokerFlow Nexus — Phase 2, Slice 1: Audit Trail

Date: 2026-12-14. Requirements: [`docs/requirements/brokerflow-nexus.md`](../../requirements/brokerflow-nexus.md).
Builds on: [the realignment design](2026-12-13-brokerflow-nexus-realignment-design.md) (phase 1, merged).

## 1. Purpose

Phase 2 builds the doc's 19-step demo flow. It is split into four slices. Each slice has its own spec, plan and pull request, and each leaves the demo working further than before.

| # | Slice | Demo steps | Services |
|---|---|---|---|
| **1** | **Audit trail** (this spec) | 18 | compliance-node, gateway, transaction-go, web-hydra |
| 2 | Agent to accepted offer | 1–7 | backoffice-go, property-go, transaction-go |
| 3 | Transaction execution | 9–14 | partner-python, compliance-node, transaction-go |
| 4 | Commission and payout, plus the full-flow checks | 15–17; one Cypress spec over all 19 steps; p95 and demo-time checks | commission-node |

The audit trail comes first because slices 2–4 add new actions, and each of them must record its audit events from the moment it ships.

After slice 1:

- every change and every authentication event is stored in compliance-node's `audit_events` table;
- the trail cannot be edited;
- the trail can be viewed per transaction and as a global log.

## 2. Decisions

| Question | Decision |
|---|---|
| Where is the trail viewed? | Two places: an **Activity** section on each transaction page, and a global **Audit log** page with filters. |
| Who sees it? | A transaction's Activity is visible to anyone who can read that transaction. For agents, that means their own transactions only. The Audit log needs the new `audit:read` permission, held by compliance, managing broker and admin. |
| How do events reach compliance-node? | Through a **transactional outbox** in each service that changes data, plus a relay over Thrift. Events that change no data come from the gateway directly. |
| Tamper protection | **Append-only in the database.** The service role gets no UPDATE, DELETE or TRUNCATE, and triggers reject those operations, even when the table owner runs them. There is no hash chain. |
| Messaging | No message broker. The doc lists event integration as a "Future Kafka Extension". The outbox is the usual first step towards Kafka. |

## 3. Architecture and data flow

```
                         ┌──────────── same DB transaction ────────────┐
gateway ──Thrift──► transaction-go: change rows  +  INSERT audit_outbox
   │                         │
   │                         └─ audit.Relay (every 1 s) ──Thrift recordAuditEvents──┐
   │                                                                                ▼
   └─ sign-in / refresh / sign-out / denied / failed change ──Thrift──────────► compliance-node
      (in-memory queue, retried)                                              audit_events (append-only)
                                                                                    ▲
web-hydra ──► web server ──► gateway  GET /transactions/:id/activity, GET /audit ──┘ listAuditEvents
```

- **Successful changes.** The service that makes a change records its audit event in the same database transaction. It uses `audit.Record(ctx, tx, event)` from its kit, which writes to the service's own `audit_outbox` table. If the change commits, so does its event; if the change rolls back, the event goes with it.
- **Relay.** `audit.Relay` runs in the service's background. Every second it:
  1. reads up to 100 outbox rows with `FOR UPDATE SKIP LOCKED`, so two replicas never send the same row;
  2. sends them in one `ComplianceService.recordAuditEvents` call;
  3. deletes them once the call succeeds.

  If the call fails, the rows stay. The relay waits longer after each failure: 1 s, 2 s, 4 s and so on, up to 30 s, with jitter.
- **Storing.** compliance-node inserts each batch in one transaction, using `ON CONFLICT (event_id) DO NOTHING`. Delivery is at least once, but each event is stored only once.
- **Events that change nothing.** The gateway is the only place that sees sign-ins, refreshes, sign-outs, permission denials and failed changes. It sends these straight to `recordAuditEvents` through a bounded in-memory queue, retried with the same pauses as the relay. These are the only events that can be lost: those still queued when the gateway stops. Every drop is logged at error level with the event attached. The gateway stops logging its own "success" lines, because the services now record successful changes.
- **Reading.** compliance-node serves `listAuditEvents(filter, page)`, newest first. The gateway adds two REST endpoints in front of it (§7).
- **Scope of slice 1.** transaction-go is the only service that changes data today, so slice 1 builds the outbox and relay in the **Go kit only**. The Node and Python kits get theirs in the slices that first need them: commission-node in slice 4 and partner-python in slice 3. compliance-node's own changes, which arrive in slice 3, insert directly into `audit_events` within the same transaction, with no outbox needed.

## 4. Data model

### compliance-node: `audit_events`

A new migration alters the table. Phase 1 created it empty, and nothing writes to it yet.

| Column | Type | Notes |
|---|---|---|
| `id` | bigserial | Existing. Insertion order, used to break ties in sorting. |
| `event_id` | uuid NOT NULL UNIQUE | New. Makes repeated deliveries idempotent. |
| `occurred_at` | timestamptz NOT NULL | Existing. The time the recording service gives. |
| `recorded_at` | timestamptz NOT NULL DEFAULT now() | New. The time compliance-node stored the event. |
| `source` | text NOT NULL | New. The service that recorded the event, e.g. `transaction-go` or `gateway`. |
| `actor_id` | text NOT NULL | Existing. |
| `role` | text | New. |
| `action` | text NOT NULL | Existing. Format is `<resource>.<verb>` (§6). |
| `resource_type`, `resource_id` | text | Existing. |
| `outcome` | text NOT NULL CHECK IN (`success`, `denied`, `failure`) | New. |
| `details` | jsonb NOT NULL DEFAULT '{}' | Existing. A string-to-string map. |
| `request_id`, `correlation_id`, `trace_id` | text | `correlation_id` exists; the other two are new. |

Indexes:

- existing: `(resource_type, resource_id, occurred_at)`;
- new: `(occurred_at DESC, id DESC)`, `(actor_id, occurred_at DESC)` and `(action, occurred_at DESC)`.

**Append-only.** The migration:

- revokes UPDATE, DELETE and TRUNCATE on `audit_events` from the `compliance` role;
- adds a `BEFORE UPDATE OR DELETE` row trigger and a `BEFORE TRUNCATE` statement trigger. Both raise `audit_events is append-only`.

### transaction-go: `audit_outbox`

Created by migration `00002_audit_outbox.sql`. It has the same fields as `AuditEvent` (§5), keyed by `event_id uuid PRIMARY KEY`, plus two more:

- `failed_at timestamptz`;
- `error text`, set when compliance-node rejects the event (§9).

The relay reads only rows where `failed_at IS NULL`, in order of `occurred_at`.

## 5. Thrift contract (`contracts/thrift/compliance.thrift`)

```thrift
enum AuditOutcome { SUCCESS = 1, DENIED = 2, FAILURE = 3 }

struct AuditEvent {
  1: required string eventId          // UUID
  2: required string occurredAt       // RFC 3339
  3: required string source
  4: required string actorId
  5: optional string role
  6: required string action           // <resource>.<verb>
  7: required string resourceType
  8: optional string resourceId
  9: required AuditOutcome outcome
  10: optional map<string, string> details
  11: optional string requestId
  12: optional string correlationId
  13: optional string traceId
}

struct AuditFilter {
  1: optional string resourceType
  2: optional string resourceId
  3: optional string actorId
  4: optional string action
  5: optional AuditOutcome outcome
  6: optional string from             // RFC 3339, inclusive
  7: optional string to               // RFC 3339, exclusive
}

struct AuditPage {
  1: required list<AuditEvent> items
  2: required common.PageInfo page
}

service ComplianceService extends common.HealthService {
  /** Stores up to 100 events, all or nothing; an event_id already stored is skipped. */
  void recordAuditEvents(1: common.RequestContext ctx, 2: list<AuditEvent> events)
    throws (1: common.ValidationError invalid)
  /** Newest first (occurredAt, then insertion order). */
  AuditPage listAuditEvents(1: common.RequestContext ctx, 2: AuditFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
```

The change is additive, so the IDL compatibility check against `main` passes. `ValidationError` field paths name the bad event, e.g. `events[3].action`.

## 6. Actions and details

| Action | Recorded by | Resource | Details |
|---|---|---|---|
| `transaction.create` | transaction-go (success); gateway (denied, failure) | `transaction` / id | `address`, `office` |
| `milestone.complete` | transaction-go (success); gateway (denied, failure) | `transaction` / transaction id | `milestoneId`, `milestone` (title), `evidence` if given |
| `auth.login` | gateway | `session` | `username`, on failure |
| `auth.refresh`, `auth.logout` | gateway | `session` | — |

The rules:

- Every event about a transaction is filed under resource `transaction`, with the transaction's id. That way its Activity shows milestone events too.
- A denied request is recorded under the action it attempted, with outcome `denied`.
- The phase 1 gateway names, such as `transaction:create`, change to this format.
- Details never contain passwords, tokens or party contact details.

## 7. REST API and permissions

The schemas are Zod, defined in `contracts/api` and shared with web-hydra.

- **`GET /api/v3/transactions/:id/activity?page=&pageSize=`** needs `transaction:read`.
  1. The gateway first loads the transaction through `getTransaction`, using the caller's scope. A transaction outside that scope gives 404, as `getTransaction` already does.
  2. It then calls `listAuditEvents({resourceType: "transaction", resourceId: id})`.
- **`GET /api/v3/audit?actor=&action=&outcome=&from=&to=&page=&pageSize=`** needs `audit:read`.
- Both endpoints:
  - return `{ items: AuditEntry[], page }`, where `AuditEntry` is the event plus `actorName`, taken from the gateway's user directory and falling back to the id;
  - default `pageSize` to 20, with a maximum of 100;
  - take `from` and `to` as dates (`YYYY-MM-DD`) in UTC. `from` starts at 00:00 that day, and `to` includes the whole day. So `to=2026-12-13` becomes the exclusive bound `2026-12-14T00:00:00Z` in the filter.

  The screens show times in the viewer's local time zone.
- `permissions.json` gains `"audit:read": { "compliance": "all", "managing_broker": "all", "admin": "all" }`.
- The web server's `/bff/api` pass-through carries both endpoints unchanged.

## 8. Screens (web-hydra)

### Activity section on the transaction page

The section sits below the milestones and lists events newest first, 20 at a time, with a "Show more" button. Each row reads as a sentence:

> **Casey Coordinator** completed **Home inspection** · Evidence: Inspection report received · Dec 13, 17:17

- Hovering the time shows the full timestamp. Denied and failed events show their outcome as an icon and text.
- The relay delivers within about a second. After the user's own change succeeds, the section reloads once, 2 s later. It also has a Refresh button.

### Audit log page (`/audit`)

- A sidebar link "Audit log" appears only when the user holds `audit:read`. Without it, the route shows the same "Not available" state as other blocked pages.
- Filters sit in one row above the table:
  - user: a select of the demo users;
  - action: a select;
  - outcome: a select;
  - from date and to date.

  The filters live in the URL query, so a filtered view can be bookmarked and shared.
- The table is built with TanStack Table. Its columns are Time, User, Role, Action, Resource, Outcome and Details.
  - Resource links to the transaction.
  - Outcome is a badge with an icon and text: Success, Denied or Failure.
- The page has paging, an empty state ("No events match these filters") and an error state.

## 9. Failure handling

| Situation | Behaviour |
|---|---|
| compliance-node unreachable | Changes still succeed. Their events wait in the outbox, and the relay retries with growing pauses. |
| compliance-node rejects a batch (`ValidationError`) | The relay resends that batch one event at a time. Each rejected event gets `failed_at` and `error`, is logged at error level, and is not sent again. The other events are stored. |
| Gateway queue full (1,000 events) | The oldest event is dropped and logged at error level with its contents. |
| Gateway shutting down | The gateway flushes its queue for up to 5 s, then logs any events it couldn't send. |
| Reading while compliance-node is down | Both endpoints return 503 (`unavailable`). The transaction page still renders, and its Activity section shows "Activity isn't available right now" with Retry. The Audit log page shows an error state. |

Readiness does not change. transaction-go stays ready while compliance-node is down, because the outbox keeps the two apart.

## 10. Observability

- The Go kit exports these metrics through OpenTelemetry:
  - `audit_outbox_pending` (gauge): unsent rows;
  - `audit_outbox_failed` (gauge): rows rejected by compliance-node;
  - `audit_relay_errors_total` (counter).
- The gateway exports `audit_queue_dropped_total`.
- The Grafana dashboard gains an **Audit trail** row with two panels:
  - the outbox backlog and failed rows, per service;
  - relay errors and gateway drops.
- Relay calls are traced like any other Thrift call.

## 11. Testing

| Level | What it covers |
|---|---|
| Go kit (Testcontainers Postgres, fake compliance client) | `Record` fills actor, role, request, correlation and trace IDs from the context and span. The relay sends batches of up to 100 and deletes rows only after the call succeeds. It backs off after failures and isolates rejected events. Two relays running together never send the same row. The `audit` package joins the **90% critical-logic** coverage gate. |
| transaction-go | Create and complete each write one outbox row in the same transaction. A change that rolls back (e.g. dependencies open) writes none. |
| compliance-node (Testcontainers) | `recordAuditEvents`: storing the same batch twice keeps one copy; a batch with one invalid event stores nothing; an oversized batch is rejected. `listAuditEvents`: each filter, the date range, paging and newest-first order. UPDATE, DELETE and TRUNCATE on `audit_events` all fail. |
| Gateway | Activity: permission and scope (404 outside it). Audit log: needs `audit:read` (403 without), passes filters through, adds `actorName`. Direct queue: retry, overflow and shutdown flush. Denied and failed changes and auth events are sent with the right action and outcome. |
| Contract | The IDL compatibility check passes (the change is additive). Conformance covers `recordAuditEvents` and `listAuditEvents`. |
| Integration (stack) | Creating a transaction and completing a milestone show in its activity within 5 s. An agent gets 404 for another agent's transaction activity. `/audit` gives 403 to the coordinator and 200 to compliance. A sign-in and a denied request appear in `/audit`. |
| Cypress (`audit.cy.ts`) | The coordinator completes a milestone and sees it in Activity. Compliance opens the Audit log, filters by `milestone.complete` and finds it. Finance has no Audit log link. |
| Manual, during final verification | Stop compliance-node, complete a milestone, start compliance-node again. The event arrives, and the backlog panel rises and falls back. |

## 12. Docs

- **ADR-009 "Audit trail: transactional outbox"** records:
  - the outbox and relay;
  - the gateway-only events and the one case where events can be lost;
  - why there is no broker yet.
- **Runbook:** a new Audit section covering:
  - where events live;
  - how to read the trail;
  - what the backlog panels mean;
  - what to do when the backlog grows or events fail.
- **README:** the URLs and commands tables mention the Audit log.

## 13. Out of scope

- The outbox and relay in the Node and Python kits (slices 3 and 4).
- Audit events for the features of slices 2–4. Each slice records its own.
- Hash-chain tamper evidence, retention and archiving, exporting the trail.
- Showing changes field by field (before and after).

## 14. Acceptance

1. Creating a transaction, or completing a milestone, stores exactly one `success` event. No event is stored for a change that rolled back.
2. Sign-ins, refreshes, sign-outs, denied requests and failed changes are stored with the right outcome.
3. Stored events cannot be updated, deleted or truncated through the service's database role.
4. A transaction's Activity is visible to exactly the users who can read the transaction. The Audit log is visible only to compliance, managing broker and admin.
5. With compliance-node stopped, changes still succeed, and their events arrive once it is back.
6. All CI gates pass, including the new tests, the 90% gate on the Go kit's `audit` package, the contract checks and `audit.cy.ts`.
