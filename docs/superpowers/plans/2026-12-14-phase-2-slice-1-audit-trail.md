# Phase 2, Slice 1: Audit Trail Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every change and every authentication event is stored in compliance-node's append-only `audit_events` table, and the trail can be read per transaction (Activity) and as a global Audit log.

**Architecture:** transaction-go writes each change's audit event to its own `audit_outbox` table in the same database transaction, and an `audit.Relay` from the Go kit hands the events to compliance-node over Thrift (`recordAuditEvents`). The gateway sends the events only it sees (sign-ins, refreshes, sign-outs, denials, failed changes) through a bounded in-memory queue. compliance-node stores events idempotently by `event_id`, refuses UPDATE/DELETE/TRUNCATE, and serves `listAuditEvents`; the gateway exposes it as `GET /transactions/:id/activity` and `GET /audit`, which web-hydra shows as an Activity section and an Audit log page.

**Tech Stack:** Thrift 0.25 (IDL + `npm run codegen`), Go 1.27 + pgx 5 + OpenTelemetry metrics, Node 22 + Koa + `pg` + Jest, React 19 + TanStack Table 9 + Vitest, Testcontainers (Postgres 16), Cypress 16, Grafana.

**Spec:** [`docs/superpowers/specs/2026-12-14-phase-2-slice-1-audit-trail-design.md`](../specs/2026-12-14-phase-2-slice-1-audit-trail-design.md). Read it before starting; this plan argues from it.

## Global Constraints

- Work on branch `feat/phase-2-audit-trail`. One commit per task; messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Stage files by explicit path. A stray `NUL` file sits in the repo root and must never be committed.
- In this session, run `source "C:/Users/rishi/AppData/Local/Temp/claude/s/103847446650/scratchpad/env.sh"` before any `go`, `uv` or `podman` command.
- The stack listens on 127.0.0.1 (another process owns `[::]:8080`); Grafana is on 3001.
- Secrets come from the environment only. Never print the values in `.env` or `deploy/podman/.env`.
- Coverage gates: 80% overall in every package; 90% for critical logic — the Go kit's `audit` package (new in this slice) and the gateway's `./src/auth/` (existing).
- Actions are `<resource>.<verb>` (`transaction.create`, `milestone.complete`, `auth.login`, `auth.refresh`, `auth.logout`). Every event about a transaction uses resource type `transaction` and the transaction's id. A denied request is recorded under the permission it lacked, with `:` turned into `.`.
- Audit details never contain passwords, tokens or party contact details.
- The Thrift change is additive. Generated code under `contracts/{go,node,python,json}` comes only from `npm run codegen`; never edit it by hand.
- Outcome is always shown as an icon plus a word (Success, Denied, Failure), never colour alone.
- No new third-party dependencies. `github.com/google/uuid` (already in the module cache, used by transaction-go) becomes a direct dependency of the Go kit. Ask before downloading anything.
- Two small, deliberate departures from the spec's text: the Thrift parameter is named `rc` (as in `transaction.thrift`), not `ctx`; and the 503 body uses the gateway's existing code `service_unavailable`.

## File map

| Area | Create | Modify |
|---|---|---|
| Contract | — | `contracts/thrift/compliance.thrift`; regenerated `contracts/{go,node,python,json}` |
| compliance-node | `migrations/1765670400000_audit-trail.sql`, `src/audit.ts`, `src/audit.test.ts`, `src/audit-store.ts`, `src/audit-store.test.ts` | `src/service.ts`, `src/service.test.ts`, `src/main.ts`, `src/migrations.test.ts`, `jest.config.js` |
| Go kit | `thriftclient.go`, `thriftclient_test.go`, `audit/event.go`, `audit/event_test.go`, `audit/outbox.go`, `audit/outbox_test.go`, `audit/relay.go`, `audit/relay_test.go`, `audit/thrift.go`, `audit/thrift_test.go` | `go.mod`, `go.sum`, `package.json` |
| transaction-go | `migrations/00002_audit_outbox.sql` | `internal/store/{store,memory,postgres,contract_test,postgres_test}.go`, `internal/handler/{handler,handler_test}.go`, `cmd/transaction-go/main.go`, `go.mod`, `go.sum` |
| Node kit | `src/log.test.ts` | `src/log.ts`, `src/telemetry.ts`, `src/telemetry.test.ts`, `src/index.ts` |
| Gateway | `src/audit-queue.ts`, `src/audit-queue.test.ts`, `src/audit.test.ts`, `src/mappers/audit.ts`, `src/request-context.ts`, `src/routes/audit.ts`, `src/audit-routes.test.ts` | `src/audit.ts`, `src/app.ts`, `src/main.ts`, `src/clients.ts`, `src/auth/users.ts`, `src/middleware/auth.ts`, `src/routes/{auth,transactions}.ts`, `src/test-helpers.ts`, `src/{auth,permissions,transactions}.test.ts` |
| API contracts and security | `contracts/api/src/audit.ts`, `contracts/api/src/audit.test.ts` | `contracts/api/src/{auth,index}.ts`, `platform/security/src/permissions.json` |
| web-hydra | `src/audit-format.tsx`, `src/components/ActivitySection.tsx`, `src/components/ActivitySection.test.tsx`, `src/pages/AuditLogPage.tsx`, `src/pages/AuditLogPage.test.tsx` | `src/api.ts`, `src/format.ts`, `src/components/icons.tsx`, `src/components/Layout.tsx`, `src/components/Layout.test.tsx`, `src/pages/TransactionPage.tsx`, `src/pages/TransactionPage.test.tsx`, `src/App.tsx`, `src/test-utils.tsx` |
| Stack tests | `tests/integration/src/audit.test.ts`, `tests/cypress/cypress/e2e/audit.cy.ts` | — |
| Ops and docs | `docs/adr/ADR-009-audit-trail-outbox.md` | `compose.yaml`, `deploy/podman/grafana/dashboards/brokerflow-services.json`, `docs/runbook.md`, `README.md` |

---

### Task 1: Thrift contract for the audit trail

**Files:**
- Modify: `contracts/thrift/compliance.thrift`
- Regenerate: `contracts/go/gen/compliance/*`, `contracts/node/gen/Compliance*`, `contracts/node/gen/compliance_types.*`, `contracts/python/**/compliance/*`, `contracts/json/compliance.json`

**Interfaces:**
- Produces (Go, `brokerflow/contracts/gen/compliance`): `AuditEvent{EventId, OccurredAt, Source, ActorId string; Role *string; Action, ResourceType string; ResourceId *string; Outcome AuditOutcome; Details map[string]string; RequestId, CorrelationId, TraceId *string}`, `AuditOutcome_SUCCESS|DENIED|FAILURE`, `ComplianceService` interface with `RecordAuditEvents(ctx, rc *common.RequestContext, events []*AuditEvent) error` and `ListAuditEvents(ctx, rc, filter *AuditFilter, page *common.PageRequest) (*AuditPage, error)`, `NewComplianceServiceClientFactory`, `NewComplianceServiceProcessor`.
- Produces (Node, `@brokerflow/contracts`): `compliance.AuditEvent`, `compliance.AuditFilter`, `compliance.AuditPage`, `compliance.AuditOutcome` (SUCCESS = 1, DENIED = 2, FAILURE = 3), `ComplianceService.Client#recordAuditEvents(rc, events)` and `#listAuditEvents(rc, filter, page)`.

- [ ] **Step 1: Write the IDL**

Replace `contracts/thrift/compliance.thrift` with:

```thrift
// Compliance & Documents (Node.js): checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock.
// Owned records: Document, Checklist, Review, AuditEvent.
// The audit trail comes first (phase 2, slice 1; ADR-009). Document and review operations follow in slice 3.

include "common.thrift"

namespace go compliance
namespace py brokerflow_contracts.compliance

enum AuditOutcome {
  SUCCESS = 1
  DENIED = 2
  FAILURE = 3
}

/** One thing a user or service did. Services record it in their outbox; the gateway sends its own directly. */
struct AuditEvent {
  1: required string eventId          // UUID; repeated deliveries of the same id are stored once
  2: required string occurredAt       // RFC 3339
  3: required string source           // the recording service, e.g. "transaction-go" or "gateway"
  4: required string actorId
  5: optional string role
  6: required string action           // <resource>.<verb>, e.g. "milestone.complete"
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
  /** Stores up to 100 events, all or nothing; an eventId already stored is skipped. */
  void recordAuditEvents(1: common.RequestContext rc, 2: list<AuditEvent> events)
    throws (1: common.ValidationError invalid)

  /** Newest first (occurredAt, then insertion order). */
  AuditPage listAuditEvents(1: common.RequestContext rc, 2: AuditFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
```

- [ ] **Step 2: Regenerate the bindings**

Run: `npm run codegen`
Expected: exits 0; `git status --short contracts/` lists changed files under `contracts/go`, `contracts/node`, `contracts/python` and `contracts/json` only.

- [ ] **Step 3: Check compatibility and the services still compile**

Run: `npm run test:contract:static`
Expected: PASS. The compatibility check against `main` reports the change as additive.

Run: `npm run lint -w @brokerflow/compliance-node -w @brokerflow/gateway`
Expected: PASS (`ComplianceService.Processor` takes `handler: object`, so the missing methods do not break the build; Task 3 adds them).

Run (Go): `source "<env.sh>" && cd services/transaction-go && go build ./... && cd ../../platform/observability/go && go build ./...`
Expected: no output.

- [ ] **Step 4: Commit**

```bash
git add contracts/thrift/compliance.thrift contracts/go contracts/node contracts/python contracts/json
git commit -m "feat(contracts): add the audit trail to ComplianceService

recordAuditEvents and listAuditEvents, additive to the phase 1 IDL.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: compliance-node — an append-only `audit_events`

**Files:**
- Create: `services/compliance-node/migrations/1765670400000_audit-trail.sql`
- Test: `services/compliance-node/src/migrations.test.ts`

**Interfaces:**
- Produces: table `compliance.audit_events` with columns `id, event_id (uuid UNIQUE), occurred_at, recorded_at, source, actor_id, role, action, resource_type, resource_id, outcome ('success'|'denied'|'failure'), details (jsonb), request_id, correlation_id, trace_id`; UPDATE, DELETE and TRUNCATE raise `audit_events is append-only`.

- [ ] **Step 1: Write the failing tests**

In `src/migrations.test.ts`, add `import { randomUUID } from "node:crypto";` at the top, and these tests inside the `describe` block, after "allows only known review states":

```ts
  const insertEvent = (eventId: string, outcome = "success") =>
    client.query(
      `INSERT INTO compliance.audit_events (event_id, occurred_at, source, actor_id, action, resource_type, resource_id, outcome)
       VALUES ($1, now(), 'transaction-go', 'u-coordinator', 'milestone.complete', 'transaction', 't-1', $2)`,
      [eventId, outcome],
    );

  it("stores each audit event id once", async () => {
    const id = randomUUID();
    await insertEvent(id);
    await expect(insertEvent(id)).rejects.toThrow(/unique/i);
  });

  it("allows only known audit outcomes", async () => {
    await expect(insertEvent(randomUUID(), "maybe")).rejects.toThrow(/check constraint/i);
  });

  it.each([
    ["UPDATE", "UPDATE compliance.audit_events SET action = 'edited.action'"],
    ["DELETE", "DELETE FROM compliance.audit_events"],
    ["TRUNCATE", "TRUNCATE compliance.audit_events"],
  ])("refuses %s on audit_events, even for the table's owner", async (_name, sql) => {
    await insertEvent(randomUUID());
    await expect(client.query(sql)).rejects.toThrow("audit_events is append-only");
  });

  it("takes UPDATE, DELETE and TRUNCATE away from the role that ran the migration", async () => {
    const { rows } = await client.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.table_privileges
       WHERE table_schema = 'compliance' AND table_name = 'audit_events' AND grantee = current_user`,
    );
    const granted = rows.map((r) => r.privilege_type);
    expect(granted).toEqual(expect.arrayContaining(["INSERT", "SELECT"]));
    for (const privilege of ["UPDATE", "DELETE", "TRUNCATE"]) expect(granted).not.toContain(privilege);
  });
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/migrations.test.ts`
Expected: FAIL — `column "event_id" of relation "audit_events" does not exist`.

- [ ] **Step 3: Write the migration**

Create `services/compliance-node/migrations/1765670400000_audit-trail.sql`:

```sql
-- Up Migration
-- The audit trail (ADR-009). Events arrive from every service through ComplianceService.recordAuditEvents.
-- Phase 1 created audit_events empty and nothing wrote to it, so the new NOT NULL columns need no backfill.
ALTER TABLE audit_events
    ADD COLUMN event_id    uuid        NOT NULL,
    ADD COLUMN recorded_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN source      text        NOT NULL,
    ADD COLUMN role        text,
    ADD COLUMN outcome     text        NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
    ADD COLUMN request_id  text,
    ADD COLUMN trace_id    text,
    ADD CONSTRAINT audit_events_event_id_key UNIQUE (event_id);

CREATE INDEX audit_events_recent ON audit_events (occurred_at DESC, id DESC);
CREATE INDEX audit_events_actor  ON audit_events (actor_id, occurred_at DESC);
CREATE INDEX audit_events_action ON audit_events (action, occurred_at DESC);

-- Append-only. The service role owns the table, so it could grant itself the privileges back:
-- the triggers refuse the changes even then.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_events FROM PUBLIC, CURRENT_USER;

CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER audit_events_no_change BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
    FOR EACH STATEMENT EXECUTE FUNCTION audit_events_append_only();

-- Down Migration
DROP TRIGGER audit_events_no_truncate ON audit_events;
DROP TRIGGER audit_events_no_change ON audit_events;
DROP FUNCTION audit_events_append_only();
GRANT UPDATE, DELETE, TRUNCATE ON audit_events TO CURRENT_USER;
DROP INDEX audit_events_action;
DROP INDEX audit_events_actor;
DROP INDEX audit_events_recent;
ALTER TABLE audit_events
    DROP CONSTRAINT audit_events_event_id_key,
    DROP COLUMN trace_id,
    DROP COLUMN request_id,
    DROP COLUMN outcome,
    DROP COLUMN role,
    DROP COLUMN source,
    DROP COLUMN recorded_at,
    DROP COLUMN event_id;
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/migrations.test.ts`
Expected: PASS, 10 tests (the 4 existing ones, 6 new).

- [ ] **Step 5: Commit**

```bash
git add services/compliance-node/migrations/1765670400000_audit-trail.sql services/compliance-node/src/migrations.test.ts
git commit -m "feat(compliance-node): make audit_events append-only

New event_id, source, role, outcome, request_id and trace_id columns; UPDATE,
DELETE and TRUNCATE are revoked and refused by triggers.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: compliance-node — store and serve audit events

**Files:**
- Create: `services/compliance-node/src/audit.ts`, `src/audit.test.ts`, `src/audit-store.ts`, `src/audit-store.test.ts`
- Modify: `src/service.ts`, `src/service.test.ts`, `src/main.ts`, `jest.config.js`

**Interfaces:**
- Consumes: the Task 1 Node bindings; the Task 2 table.
- Produces: `AuditRepository { record(events: AuditEvent[]): Promise<void>; list(filter: AuditFilter, page: number, pageSize: number): Promise<{ items: AuditEvent[]; total: number }> }`; `createHandler(version: string, checks: ReadyChecks | undefined, audit: AuditRepository)`; `class AuditStore implements AuditRepository` (constructor takes a `pg.Pool`); `validateEvents`, `validateQuery`, `whereClause`, `toAuditEvent`, `MAX_BATCH = 100`, `MAX_PAGE_SIZE = 100`.

- [ ] **Step 1: Write the failing unit tests for validation and mapping**

Create `services/compliance-node/src/audit.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import { compliance } from "@brokerflow/contracts";
import { MAX_BATCH, toAuditEvent, validateEvents, validateQuery, whereClause, type AuditRow } from "./audit.js";

const { AuditEvent, AuditFilter, AuditOutcome } = compliance;

const event = (over: Record<string, unknown> = {}) =>
  new AuditEvent({
    eventId: "0b7e6c1a-7a5c-4f43-9c11-1d4a5f0e8a21",
    occurredAt: "2027-01-05T10:00:00.123456Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId: "t-1",
    outcome: AuditOutcome.SUCCESS,
    details: { milestone: "Home inspection" },
    ...over,
  });

const fields = (errors: { field: string }[]) => errors.map((e) => e.field);

describe("validateEvents", () => {
  it("accepts well-formed events", () => {
    expect(validateEvents([event(), event({ role: null, resourceId: null, details: null })])).toEqual([]);
  });

  it("names each bad field with the event's position", () => {
    const bad = event({
      eventId: "not-a-uuid",
      occurredAt: "yesterday",
      source: "",
      action: "Transaction:Create",
      outcome: 9,
      details: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, "v"])),
    });
    expect(fields(validateEvents([event(), bad]))).toEqual([
      "events[1].eventId",
      "events[1].occurredAt",
      "events[1].source",
      "events[1].action",
      "events[1].outcome",
      "events[1].details",
    ]);
  });

  it("refuses more than 100 events in one call", () => {
    const errors = validateEvents(Array.from({ length: MAX_BATCH + 1 }, () => event()));
    expect(errors).toEqual([expect.objectContaining({ field: "events", message: "At most 100 events per call" })]);
  });
});

describe("validateQuery", () => {
  it("accepts an empty filter and the default page", () => {
    expect(validateQuery(new AuditFilter(), 1, 20)).toEqual([]);
  });

  it("names bad dates, outcomes and paging", () => {
    const filter = new AuditFilter({ from: "2027-01-05", to: "soon", outcome: 9 });
    expect(fields(validateQuery(filter, 0, 101))).toEqual(["filter.from", "filter.to", "filter.outcome", "page.page", "page.pageSize"]);
  });
});

describe("whereClause", () => {
  it("is empty without filters", () => {
    expect(whereClause(new AuditFilter())).toEqual({ sql: "", params: [] });
  });

  it("numbers the parameters in order", () => {
    const filter = new AuditFilter({
      resourceType: "transaction",
      resourceId: "t-1",
      actorId: "u-agent",
      action: "milestone.complete",
      outcome: AuditOutcome.DENIED,
      from: "2027-01-05T00:00:00Z",
      to: "2027-01-06T00:00:00Z",
    });
    expect(whereClause(filter)).toEqual({
      sql: "WHERE resource_type = $1 AND resource_id = $2 AND actor_id = $3 AND action = $4 AND outcome = $5 AND occurred_at >= $6 AND occurred_at < $7",
      params: ["transaction", "t-1", "u-agent", "milestone.complete", "denied", "2027-01-05T00:00:00Z", "2027-01-06T00:00:00Z"],
    });
  });
});

describe("toAuditEvent", () => {
  it("maps a row back to the Thrift event", () => {
    const row: AuditRow = {
      event_id: "0b7e6c1a-7a5c-4f43-9c11-1d4a5f0e8a21",
      occurred_at: new Date("2027-01-05T10:00:00.000Z"),
      source: "gateway",
      actor_id: "anonymous",
      role: null,
      action: "auth.login",
      resource_type: "session",
      resource_id: null,
      outcome: "failure",
      details: { username: "nobody" },
      request_id: "r-1",
      correlation_id: null,
      trace_id: null,
    };
    expect(toAuditEvent(row)).toMatchObject({
      eventId: row.event_id,
      occurredAt: "2027-01-05T10:00:00.000Z",
      source: "gateway",
      actorId: "anonymous",
      role: null,
      action: "auth.login",
      resourceType: "session",
      resourceId: null,
      outcome: AuditOutcome.FAILURE,
      details: { username: "nobody" },
      requestId: "r-1",
    });
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/audit.test.ts`
Expected: FAIL — `Cannot find module './audit.js'`.

- [ ] **Step 3: Write `src/audit.ts`**

```ts
// The audit trail's rules (ADR-009): what an event must look like, how a query filters, and how rows map back.
import { common, compliance } from "@brokerflow/contracts";

export type AuditEvent = InstanceType<typeof compliance.AuditEvent>;
export type AuditFilter = InstanceType<typeof compliance.AuditFilter>;
type FieldError = InstanceType<typeof common.FieldError>;

export const MAX_BATCH = 100;
export const MAX_PAGE_SIZE = 100;
const MAX_TEXT = 200;
const MAX_DETAILS = 20;
const MAX_DETAIL_VALUE = 2000; // milestone evidence may be up to 2000 characters

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z][a-z_]*\.[a-z][a-z_]*$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export type OutcomeName = "success" | "denied" | "failure";

export const OUTCOME_NAMES: Partial<Record<number, OutcomeName>> = {
  [compliance.AuditOutcome.SUCCESS]: "success",
  [compliance.AuditOutcome.DENIED]: "denied",
  [compliance.AuditOutcome.FAILURE]: "failure",
};

const OUTCOME_VALUES: Record<OutcomeName, number> = {
  success: compliance.AuditOutcome.SUCCESS,
  denied: compliance.AuditOutcome.DENIED,
  failure: compliance.AuditOutcome.FAILURE,
};

/** A row of audit_events as pg returns it. */
export interface AuditRow {
  event_id: string;
  occurred_at: Date;
  source: string;
  actor_id: string;
  role: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: OutcomeName;
  details: Record<string, string>;
  request_id: string | null;
  correlation_id: string | null;
  trace_id: string | null;
}

const fieldError = (field: string, message: string) => new common.FieldError({ field, message });
const isTimestamp = (value: string) => TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value));
const isText = (value: string | null | undefined) => typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT;

/** Field errors for a batch, named like "events[3].action"; empty when the batch may be stored. */
export function validateEvents(events: AuditEvent[]): FieldError[] {
  if (events.length > MAX_BATCH) return [fieldError("events", `At most ${MAX_BATCH} events per call`)];
  const errors: FieldError[] = [];
  events.forEach((event, i) => {
    const at = (name: string) => `events[${i}].${name}`;
    if (!UUID.test(event.eventId ?? "")) errors.push(fieldError(at("eventId"), "Must be a UUID"));
    if (!isTimestamp(event.occurredAt ?? "")) errors.push(fieldError(at("occurredAt"), "Must be an RFC 3339 timestamp"));
    for (const name of ["source", "actorId"] as const) {
      if (!isText(event[name])) errors.push(fieldError(at(name), `Must be 1–${MAX_TEXT} characters`));
    }
    if (!isText(event.action) || !ACTION.test(event.action)) errors.push(fieldError(at("action"), "Must look like resource.verb"));
    if (!isText(event.resourceType)) errors.push(fieldError(at("resourceType"), `Must be 1–${MAX_TEXT} characters`));
    if (!OUTCOME_NAMES[event.outcome]) errors.push(fieldError(at("outcome"), "Unknown outcome"));
    const details = Object.entries(event.details ?? {});
    if (details.length > MAX_DETAILS || details.some(([key, value]) => key.length > MAX_TEXT || String(value).length > MAX_DETAIL_VALUE)) {
      errors.push(fieldError(at("details"), `At most ${MAX_DETAILS} entries of up to ${MAX_DETAIL_VALUE} characters`));
    }
  });
  return errors;
}

/** Field errors for a listAuditEvents call. */
export function validateQuery(filter: AuditFilter, page: number, pageSize: number): FieldError[] {
  const errors: FieldError[] = [];
  if (filter.from && !isTimestamp(filter.from)) errors.push(fieldError("filter.from", "Must be an RFC 3339 timestamp"));
  if (filter.to && !isTimestamp(filter.to)) errors.push(fieldError("filter.to", "Must be an RFC 3339 timestamp"));
  if (filter.outcome != null && !OUTCOME_NAMES[filter.outcome]) errors.push(fieldError("filter.outcome", "Unknown outcome"));
  if (!Number.isInteger(page) || page < 1) errors.push(fieldError("page.page", "Must be 1 or more"));
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    errors.push(fieldError("page.pageSize", `Must be 1–${MAX_PAGE_SIZE}`));
  }
  return errors;
}

export function toValidationError(fields: FieldError[]) {
  return new common.ValidationError({ message: "Audit request is invalid", fields });
}

/** The WHERE clause for a filter, with $1… parameters in order. */
export function whereClause(filter: AuditFilter): { sql: string; params: unknown[] } {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const add = (condition: string, value: unknown) => {
    params.push(value);
    conditions.push(`${condition} $${params.length}`);
  };
  if (filter.resourceType) add("resource_type =", filter.resourceType);
  if (filter.resourceId) add("resource_id =", filter.resourceId);
  if (filter.actorId) add("actor_id =", filter.actorId);
  if (filter.action) add("action =", filter.action);
  if (filter.outcome != null) add("outcome =", OUTCOME_NAMES[filter.outcome]);
  if (filter.from) add("occurred_at >=", filter.from);
  if (filter.to) add("occurred_at <", filter.to);
  return { sql: conditions.length ? `WHERE ${conditions.join(" AND ")}` : "", params };
}

export function toAuditEvent(row: AuditRow): AuditEvent {
  return new compliance.AuditEvent({
    eventId: row.event_id,
    occurredAt: row.occurred_at.toISOString(),
    source: row.source,
    actorId: row.actor_id,
    role: row.role ?? undefined,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id ?? undefined,
    outcome: OUTCOME_VALUES[row.outcome],
    details: row.details,
    requestId: row.request_id ?? undefined,
    correlationId: row.correlation_id ?? undefined,
    traceId: row.trace_id ?? undefined,
  });
}
```

- [ ] **Step 4: Run the unit tests to see them pass**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/audit.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Write the failing store tests (Testcontainers)**

Create `services/compliance-node/src/audit-store.test.ts`. The table refuses DELETE, so each test uses its own resource id instead of cleaning up.

```ts
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { compliance } from "@brokerflow/contracts";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";
import { AuditStore } from "./audit-store.js";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const { AuditEvent, AuditFilter, AuditOutcome } = compliance;

function event(resourceId: string, over: Record<string, unknown> = {}) {
  return new AuditEvent({
    eventId: randomUUID(),
    occurredAt: "2027-01-05T10:00:00.000Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId,
    outcome: AuditOutcome.SUCCESS,
    details: { milestone: "Home inspection" },
    requestId: "r-1",
    correlationId: "c-1",
    traceId: "0af7651916cd43dd8448eb211c80319c",
    ...over,
  });
}

(containersDisabled ? describe.skip : describe)("AuditStore on Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let store: AuditStore;

  beforeAll(async () => {
    postgres = await startPostgres();
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query("CREATE SCHEMA compliance");
    await admin.end();
    await migrate(postgres.url, MIGRATIONS, "compliance");
    pool = new pg.Pool({ connectionString: postgres.url, options: "-c search_path=compliance" });
    store = new AuditStore(pool);
  });
  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  const byResource = (resourceId: string, over: Record<string, unknown> = {}) =>
    store.list(new AuditFilter({ resourceType: "transaction", resourceId, ...over }), 1, 20);

  it("round-trips every field", async () => {
    const r = randomUUID();
    const e = event(r);
    await store.record([e]);
    const { items, total } = await byResource(r);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      eventId: e.eventId,
      occurredAt: "2027-01-05T10:00:00.000Z",
      source: "transaction-go",
      actorId: "u-coordinator",
      role: "coordinator",
      action: "milestone.complete",
      resourceType: "transaction",
      resourceId: r,
      outcome: AuditOutcome.SUCCESS,
      details: { milestone: "Home inspection" },
      requestId: "r-1",
      correlationId: "c-1",
      traceId: "0af7651916cd43dd8448eb211c80319c",
    });
  });

  it("stores a repeated batch once", async () => {
    const r = randomUUID();
    const batch = [event(r), event(r)];
    await store.record(batch);
    await store.record(batch);
    expect((await byResource(r)).total).toBe(2);
  });

  it("stores nothing when one event of the batch cannot be stored", async () => {
    const r = randomUUID();
    await expect(store.record([event(r), event(r, { outcome: 9 })])).rejects.toThrow(/null value in column "outcome"/);
    expect((await byResource(r)).total).toBe(0);
  });

  it("lists newest first, then by insertion order, a page at a time", async () => {
    const r = randomUUID();
    const first = event(r, { occurredAt: "2027-01-05T09:00:00.000Z" });
    const second = event(r, { occurredAt: "2027-01-05T11:00:00.000Z" });
    const third = event(r, { occurredAt: "2027-01-05T11:00:00.000Z" });
    await store.record([first, second, third]);
    expect((await byResource(r)).items.map((e) => e.eventId)).toEqual([third.eventId, second.eventId, first.eventId]);
    const page2 = await store.list(new AuditFilter({ resourceId: r }), 2, 2);
    expect(page2).toMatchObject({ total: 3, items: [{ eventId: first.eventId }] });
  });

  it("filters by actor, action, outcome and time range", async () => {
    const r = randomUUID();
    const login = event(r, { actorId: "u-finance", action: "auth.login", occurredAt: "2027-01-04T23:59:59.000Z" });
    const denied = event(r, { actorId: "u-finance", action: "transaction.create", outcome: AuditOutcome.DENIED, occurredAt: "2027-01-05T08:00:00.000Z" });
    const done = event(r, { occurredAt: "2027-01-06T00:00:00.000Z" });
    await store.record([login, denied, done]);
    const ids = async (over: Record<string, unknown>) => (await byResource(r, over)).items.map((e) => e.eventId);
    expect(await ids({ actorId: "u-finance" })).toEqual([denied.eventId, login.eventId]);
    expect(await ids({ action: "auth.login" })).toEqual([login.eventId]);
    expect(await ids({ outcome: AuditOutcome.DENIED })).toEqual([denied.eventId]);
    expect(await ids({ from: "2027-01-05T00:00:00.000Z", to: "2027-01-06T00:00:00.000Z" })).toEqual([denied.eventId]);
  });
});
```

- [ ] **Step 6: Run them to see them fail**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/audit-store.test.ts`
Expected: FAIL — `Cannot find module './audit-store.js'`.

- [ ] **Step 7: Write `src/audit-store.ts`**

```ts
import type pg from "pg";
import { OUTCOME_NAMES, toAuditEvent, whereClause, type AuditEvent, type AuditFilter, type AuditRow } from "./audit.js";

const COLUMNS =
  "event_id, occurred_at, source, actor_id, role, action, resource_type, resource_id, outcome, details, request_id, correlation_id, trace_id";

const INSERT = `INSERT INTO audit_events (${COLUMNS})
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
  ON CONFLICT (event_id) DO NOTHING`;

/** audit_events in Postgres. The migration makes it append-only: this class only inserts and reads. */
export class AuditStore {
  constructor(private readonly pool: pg.Pool) {}

  /** Stores the batch in one transaction. An event_id already stored is skipped, so redelivery is harmless. */
  async record(events: AuditEvent[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const e of events) {
        await client.query(INSERT, [
          e.eventId,
          e.occurredAt,
          e.source,
          e.actorId,
          e.role ?? null,
          e.action,
          e.resourceType,
          e.resourceId ?? null,
          OUTCOME_NAMES[e.outcome] ?? null,
          e.details ?? {},
          e.requestId ?? null,
          e.correlationId ?? null,
          e.traceId ?? null,
        ]);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  /** Newest first: occurred_at, then insertion order. */
  async list(filter: AuditFilter, page: number, pageSize: number): Promise<{ items: AuditEvent[]; total: number }> {
    const where = whereClause(filter);
    const n = where.params.length;
    const [count, rows] = await Promise.all([
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM audit_events ${where.sql}`, where.params),
      this.pool.query<AuditRow>(
        `SELECT ${COLUMNS} FROM audit_events ${where.sql} ORDER BY occurred_at DESC, id DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...where.params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    return { items: rows.rows.map(toAuditEvent), total: count.rows[0]!.total };
  }
}
```

- [ ] **Step 8: Run the store tests to see them pass**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/audit-store.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 9: Write the failing service tests**

Replace `services/compliance-node/src/service.test.ts` with:

```ts
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, it, jest } from "@jest/globals";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { callThrift, createServiceApp, type ReadyChecks } from "@brokerflow/observability";
import type { AuditEvent } from "./audit.js";
import { createHandler, SERVICE_NAME, type AuditRepository } from "./service.js";

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

type Client = InstanceType<typeof ComplianceService.Client>;

function fakeAudit() {
  const stored: AuditEvent[] = [];
  const audit = {
    stored,
    record: jest.fn<AuditRepository["record"]>(async (events) => void stored.push(...events)),
    list: jest.fn<AuditRepository["list"]>(async () => ({ items: stored.slice(0, 1), total: stored.length })),
  };
  return audit;
}

async function call<T>(run: (c: Client) => Promise<T>, audit: AuditRepository = fakeAudit(), checks?: ReadyChecks): Promise<T> {
  const app = createServiceApp({ processor: new ComplianceService.Processor(createHandler("test", checks, audit)) });
  server = app.listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/thrift`;
  return callThrift(ComplianceService, url, run);
}

const rc = new common.RequestContext({ requestId: "r-1", userId: "gateway", role: "service" });
const event = (over: Record<string, unknown> = {}) =>
  new compliance.AuditEvent({
    eventId: "0b7e6c1a-7a5c-4f43-9c11-1d4a5f0e8a21",
    occurredAt: "2027-01-05T10:00:00.000Z",
    source: "gateway",
    actorId: "u-finance",
    action: "auth.login",
    resourceType: "session",
    outcome: compliance.AuditOutcome.SUCCESS,
    ...over,
  });

it("answers health over Thrift as compliance-node", async () => {
  const status = await call((c) => c.health());
  expect(SERVICE_NAME).toBe("compliance-node");
  expect(status.service).toBe("compliance-node");
  expect(status.state).toBe(common.HealthState.OK);
});

it("reports the database and the documents store separately", async () => {
  const status = await call((c) => c.health(), fakeAudit(), {
    database: async () => {},
    documents: async () => {
      throw new Error('bucket "brokerflow-documents" does not exist');
    },
  });
  expect(status.state).toBe(common.HealthState.DOWN);
  expect(status.checks).toEqual({ database: "ok", documents: 'bucket "brokerflow-documents" does not exist' });
});

it("stores a valid batch", async () => {
  const audit = fakeAudit();
  await call((c) => c.recordAuditEvents(rc, [event()]), audit);
  expect(audit.record).toHaveBeenCalledTimes(1);
  expect(audit.stored).toEqual([expect.objectContaining({ actorId: "u-finance", action: "auth.login" })]);
});

it("accepts an empty batch without touching the store", async () => {
  const audit = fakeAudit();
  await call((c) => c.recordAuditEvents(rc, []), audit);
  expect(audit.record).not.toHaveBeenCalled();
});

it("rejects a batch with an invalid event, naming it, and stores nothing", async () => {
  const audit = fakeAudit();
  const err = await call((c) => c.recordAuditEvents(rc, [event(), event({ action: "Bad Action" })]), audit).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(common.ValidationError);
  expect((err as InstanceType<typeof common.ValidationError>).fields.map((f) => f.field)).toEqual(["events[1].action"]);
  expect(audit.record).not.toHaveBeenCalled();
});

it("lists with the filter and page it was given", async () => {
  const audit = fakeAudit();
  audit.stored.push(event());
  const filter = new compliance.AuditFilter({ resourceType: "transaction", resourceId: "t-1" });
  const page = await call((c) => c.listAuditEvents(rc, filter, new common.PageRequest({ page: 2, pageSize: 5 })), audit);
  expect(audit.list).toHaveBeenCalledWith(expect.objectContaining({ resourceType: "transaction", resourceId: "t-1" }), 2, 5);
  expect(page.page).toMatchObject({ page: 2, pageSize: 5, total: 1 });
  expect(page.items).toHaveLength(1);
});

it("rejects a page size over 100", async () => {
  const err = await call((c) => c.listAuditEvents(rc, new compliance.AuditFilter(), new common.PageRequest({ page: 1, pageSize: 101 }))).catch(
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(common.ValidationError);
});
```

- [ ] **Step 10: Run them to see them fail**

Run: `cd services/compliance-node && NODE_OPTIONS=--experimental-vm-modules npx jest src/service.test.ts`
Expected: FAIL — `AuditRepository` is not exported and `recordAuditEvents` is not implemented (TApplicationException "Unknown method").

- [ ] **Step 11: Implement the handler**

Replace `services/compliance-node/src/service.ts` with:

```ts
// Implements the generated ComplianceService Thrift interface. Business operations are added to
// contracts/thrift/compliance.thrift first, then regenerated.
import { common, compliance } from "@brokerflow/contracts";
import { healthStatus, type ReadyChecks } from "@brokerflow/observability";
import { toValidationError, validateEvents, validateQuery, type AuditEvent, type AuditFilter } from "./audit.js";

export const SERVICE_NAME = "compliance-node";

/** Where audit events are kept: AuditStore in Postgres, a fake in tests. */
export interface AuditRepository {
  record(events: AuditEvent[]): Promise<void>;
  list(filter: AuditFilter, page: number, pageSize: number): Promise<{ items: AuditEvent[]; total: number }>;
}

type PageRequest = InstanceType<typeof common.PageRequest>;

export function createHandler(version: string, checks: ReadyChecks | undefined, audit: AuditRepository) {
  return {
    health: () => healthStatus(SERVICE_NAME, version, checks),

    async recordAuditEvents(_rc: unknown, events: AuditEvent[] | null): Promise<void> {
      const batch = events ?? [];
      const errors = validateEvents(batch);
      if (errors.length > 0) throw toValidationError(errors);
      if (batch.length > 0) await audit.record(batch);
    },

    async listAuditEvents(_rc: unknown, filter: AuditFilter | null, page: PageRequest | null) {
      const query = filter ?? new compliance.AuditFilter();
      const pageNo = page?.page ?? 1;
      const pageSize = page?.pageSize ?? 20;
      const errors = validateQuery(query, pageNo, pageSize);
      if (errors.length > 0) throw toValidationError(errors);
      const { items, total } = await audit.list(query, pageNo, pageSize);
      return new compliance.AuditPage({ items, page: new common.PageInfo({ page: pageNo, pageSize, total }) });
    },
  };
}
```

In `src/main.ts`, add `import { AuditStore } from "./audit-store.js";` and change the processor line to:

```ts
  processor: new ComplianceService.Processor(createHandler(version, checks, new AuditStore(pool))),
```

The pool connects as the `compliance` role, whose default `search_path` (`"$user"`) is the `compliance` schema, so `audit_events` resolves without a schema prefix.

In `jest.config.js`, count the store as container-backed:

```js
export default jestConfig({ exclude: ["src/main.ts"], integration: ["src/storage.ts", "src/audit-store.ts"] });
```

- [ ] **Step 12: Run the package's tests and lint**

Run: `npm test -w @brokerflow/compliance-node && npm run lint -w @brokerflow/compliance-node`
Expected: PASS; coverage above 80%.

- [ ] **Step 13: Commit**

```bash
git add services/compliance-node/src/audit.ts services/compliance-node/src/audit.test.ts services/compliance-node/src/audit-store.ts services/compliance-node/src/audit-store.test.ts services/compliance-node/src/service.ts services/compliance-node/src/service.test.ts services/compliance-node/src/main.ts services/compliance-node/jest.config.js
git commit -m "feat(compliance-node): store and list audit events

recordAuditEvents validates a batch of up to 100 and stores it in one transaction,
skipping event ids already stored; listAuditEvents filters and pages newest first.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Go kit — Thrift client and the audit outbox

**Files:**
- Create: `platform/observability/go/thriftclient.go`, `thriftclient_test.go`, `audit/event.go`, `audit/event_test.go`, `audit/outbox.go`, `audit/outbox_test.go`
- Modify: `platform/observability/go/go.mod`, `go.sum`, `package.json`

**Interfaces:**
- Consumes: Task 1 Go bindings (`brokerflow/contracts/gen/common`).
- Produces (package `observability`): `BinaryProtocol thrift.TProtocolFactory`; `type ThriftCaller struct{ URL string; HTTP *http.Client }`; `NewThriftCaller(url string, timeout time.Duration) *ThriftCaller`; `(*ThriftCaller).Transport(ctx) (thrift.TTransport, error)`.
- Produces (package `brokerflow/platform/observability/audit`): `type Outcome string` with `Success`, `Denied`, `Failure`; `type Event struct{ID string; OccurredAt time.Time; Source, ActorID, Role, Action, ResourceType, ResourceID string; Outcome Outcome; Details map[string]string; RequestID, CorrelationID, TraceID string}`; `New(ctx, rc *common.RequestContext, now time.Time, e Event) Event`; `OutboxSchema string`; `type Execer interface{ Exec(ctx, sql string, args ...any) (pgconn.CommandTag, error) }`; `Record(ctx, tx Execer, e Event) error`; `type Result struct{ Sent []string; Failed map[string]string }`; `type PostgresOutbox struct{ Pool *pgxpool.Pool }` with `Claim(ctx, limit int, fn func([]Event) (Result, error)) (int, error)` and `Counts(ctx) (pending, failed int64, err error)`.

- [ ] **Step 1: Write the failing Thrift client test**

Create `platform/observability/go/thriftclient_test.go`:

```go
package observability

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/common"
)

type healthStub struct{}

func (healthStub) Health(context.Context) (*common.HealthStatus, error) {
	return &common.HealthStatus{Service: "stub", Version: "1", State: common.HealthState_OK, Checks: map[string]string{}}, nil
}

func TestThriftCallerCallsWithTheRequestAndCorrelationIDs(t *testing.T) {
	var got http.Header
	h := NewHandler(Options{Name: "stub", Version: "1", Processor: common.NewHealthServiceProcessor(healthStub{})})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/thrift" {
			got = r.Header.Clone()
		}
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)

	ctx := WithCorrelationID(WithRequestID(context.Background(), "req-1"), "corr-1")
	trans, err := NewThriftCaller(srv.URL+"/thrift", time.Second).Transport(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = trans.Close() }()
	status, err := common.NewHealthServiceClientFactory(trans, BinaryProtocol).Health(ctx)
	if err != nil || status.Service != "stub" {
		t.Fatalf("health = %+v err=%v", status, err)
	}
	if got.Get("X-Request-Id") != "req-1" || got.Get("X-Correlation-Id") != "corr-1" {
		t.Errorf("headers = %v", got)
	}
}

func TestThriftCallerFailsWhenUnreachable(t *testing.T) {
	trans, err := NewThriftCaller("http://127.0.0.1:1/thrift", time.Second).Transport(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := common.NewHealthServiceClientFactory(trans, BinaryProtocol).Health(context.Background()); err == nil {
		t.Fatal("expected an error from an unreachable service")
	}
}
```

- [ ] **Step 2: Run it to see it fail**

Run: `source "<env.sh>" && cd platform/observability/go && go test -run TestThriftCaller .`
Expected: FAIL — `undefined: NewThriftCaller`, `undefined: BinaryProtocol`.

- [ ] **Step 3: Write `thriftclient.go`**

```go
package observability

import (
	"context"
	"net/http"
	"time"

	"github.com/apache/thrift/lib/go/thrift"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

// BinaryProtocol is the protocol every BrokerFlow service speaks over HTTP (ADR-002).
var BinaryProtocol thrift.TProtocolFactory = thrift.NewTBinaryProtocolFactoryConf(nil)

// ThriftCaller calls another service's Thrift endpoint (POST /thrift) with a timeout and tracing,
// passing on the request and correlation ids from the context.
type ThriftCaller struct {
	URL  string
	HTTP *http.Client
}

func NewThriftCaller(url string, timeout time.Duration) *ThriftCaller {
	return &ThriftCaller{URL: url, HTTP: &http.Client{Timeout: timeout, Transport: otelhttp.NewTransport(http.DefaultTransport)}}
}

// Transport opens a transport for one call. A transport buffers its request, so open one per call.
func (c *ThriftCaller) Transport(ctx context.Context) (thrift.TTransport, error) {
	trans, err := thrift.NewTHttpClientWithOptions(c.URL, thrift.THttpClientOptions{Client: c.HTTP})
	if err != nil {
		return nil, err
	}
	if h, ok := trans.(*thrift.THttpClient); ok {
		if id := RequestID(ctx); id != "" {
			h.SetHeader("X-Request-Id", id)
		}
		if id := CorrelationID(ctx); id != "" {
			h.SetHeader("X-Correlation-Id", id)
		}
	}
	return trans, nil
}
```

- [ ] **Step 4: Run the test to see it pass**

Run: `go test -run TestThriftCaller .`
Expected: PASS.

- [ ] **Step 5: Write the failing event test**

Create `platform/observability/go/audit/event_test.go`:

```go
package audit

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel/trace"

	"brokerflow/contracts/gen/common"
)

func TestNewFillsTheCallerTheTimeAndTheIDs(t *testing.T) {
	traceID, _ := trace.TraceIDFromHex("0af7651916cd43dd8448eb211c80319c")
	spanID, _ := trace.SpanIDFromHex("b7ad6b7169203331")
	ctx := trace.ContextWithSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{TraceID: traceID, SpanID: spanID}))
	correlation := "corr-1"
	rc := &common.RequestContext{RequestId: "req-1", UserId: "u-coordinator", Role: "coordinator", CorrelationId: &correlation}
	now := time.Date(2027, 1, 5, 10, 0, 0, 0, time.FixedZone("EST", -5*3600))

	got := New(ctx, rc, now, Event{Source: "transaction-go", Action: "transaction.create", ResourceType: "transaction", ResourceID: "t-1",
		Details: map[string]string{"office": "Downtown"}})

	if _, err := uuid.Parse(got.ID); err != nil {
		t.Errorf("id %q is not a UUID", got.ID)
	}
	want := Event{
		ID: got.ID, OccurredAt: now.UTC(), Source: "transaction-go", ActorID: "u-coordinator", Role: "coordinator",
		Action: "transaction.create", ResourceType: "transaction", ResourceID: "t-1", Outcome: Success,
		Details: map[string]string{"office": "Downtown"}, RequestID: "req-1", CorrelationID: "corr-1",
		TraceID: "0af7651916cd43dd8448eb211c80319c",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("New() = %+v\nwant %+v", got, want)
	}
	if got.OccurredAt.Location() != time.UTC {
		t.Errorf("time not in UTC: %v", got.OccurredAt)
	}
}

func TestNewWithoutCallerOrSpan(t *testing.T) {
	got := New(context.Background(), nil, time.Now(), Event{Action: "transaction.create", Outcome: Failure})
	if got.ActorID != "unknown" || got.TraceID != "" || got.Outcome != Failure || got.RequestID != "" {
		t.Errorf("New() = %+v", got)
	}
}
```

- [ ] **Step 6: Run it to see it fail**

Run: `go test ./audit/`
Expected: FAIL — `undefined: New`, `undefined: Event`.

- [ ] **Step 7: Write `audit/event.go` and make uuid a direct dependency**

```go
// Package audit records what users and services do (ADR-009). A service writes each event to its own
// audit_outbox table in the same database transaction as the change it describes (Record); a Relay hands
// the events to compliance-node, which keeps the append-only trail.
package audit

import (
	"context"
	"time"

	"github.com/google/uuid"
	"go.opentelemetry.io/otel/trace"

	"brokerflow/contracts/gen/common"
)

type Outcome string

const (
	Success Outcome = "success"
	Denied  Outcome = "denied"
	Failure Outcome = "failure"
)

// Event is one audit event. Action is "<resource>.<verb>", e.g. "milestone.complete". Events about a
// transaction use ResourceType "transaction" and the transaction's id, so its Activity lists them all.
type Event struct {
	ID            string
	OccurredAt    time.Time
	Source        string
	ActorID       string
	Role          string
	Action        string
	ResourceType  string
	ResourceID    string
	Outcome       Outcome
	Details       map[string]string
	RequestID     string
	CorrelationID string
	TraceID       string
}

// New completes e for a change made at now on behalf of the caller in rc: a fresh id, the time in UTC,
// the actor and role, the request and correlation ids, and the trace id of the span in ctx.
// e names the change (Source, Action, ResourceType, ResourceID, Details); Outcome defaults to Success.
func New(ctx context.Context, rc *common.RequestContext, now time.Time, e Event) Event {
	e.ID = uuid.NewString()
	e.OccurredAt = now.UTC()
	if e.Outcome == "" {
		e.Outcome = Success
	}
	if rc != nil {
		e.ActorID = rc.UserId
		e.Role = rc.Role
		e.RequestID = rc.RequestId
		e.CorrelationID = rc.GetCorrelationId()
	}
	if e.ActorID == "" {
		e.ActorID = "unknown"
	}
	if sc := trace.SpanContextFromContext(ctx); sc.HasTraceID() {
		e.TraceID = sc.TraceID().String()
	}
	return e
}
```

Run: `go mod tidy`
Expected: `github.com/google/uuid v1.6.0` moves from the indirect block to the direct `require` block; no download (the module is in the cache).

- [ ] **Step 8: Run the event tests to see them pass**

Run: `go test ./audit/`
Expected: PASS.

- [ ] **Step 9: Write the failing outbox tests (Testcontainers)**

Create `platform/observability/go/audit/outbox_test.go`:

```go
package audit

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"brokerflow/platform/observability/testsupport"
)

// newOutbox gives each test its own schema holding an empty audit_outbox.
func newOutbox(t *testing.T) PostgresOutbox {
	t.Helper()
	base := testsupport.PostgresURL(t)
	ctx := context.Background()
	schema := fmt.Sprintf("audit_test_%d", time.Now().UnixNano())
	admin, err := pgxpool.New(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		admin.Close()
	})
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	q.Set("search_path", schema)
	u.RawQuery = q.Encode()
	pool, err := pgxpool.New(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, OutboxSchema); err != nil {
		t.Fatal(err)
	}
	return PostgresOutbox{Pool: pool}
}

var base = time.Date(2027, 1, 5, 10, 0, 0, 123456000, time.UTC)

func sample(i int) Event {
	return Event{
		ID: fmt.Sprintf("00000000-0000-4000-8000-%012d", i), OccurredAt: base.Add(time.Duration(i) * time.Second),
		Source: "transaction-go", ActorID: "u-coordinator", Role: "coordinator", Action: "milestone.complete",
		ResourceType: "transaction", ResourceID: "t-1", Outcome: Success, Details: map[string]string{"milestone": "Appraisal"},
		RequestID: "req-1", CorrelationID: "corr-1", TraceID: "0af7651916cd43dd8448eb211c80319c",
	}
}

func record(t *testing.T, o PostgresOutbox, events ...Event) {
	t.Helper()
	err := pgx.BeginFunc(context.Background(), o.Pool, func(tx pgx.Tx) error {
		for _, e := range events {
			if err := Record(context.Background(), tx, e); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func counts(t *testing.T, o PostgresOutbox) [2]int64 {
	t.Helper()
	pending, failed, err := o.Counts(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return [2]int64{pending, failed}
}

func TestRecordAndClaimRoundTrip(t *testing.T) {
	o := newOutbox(t)
	plain := Event{ID: "00000000-0000-4000-8000-000000000009", OccurredAt: base.Add(time.Hour), Source: "transaction-go",
		ActorID: "u-agent", Action: "transaction.create", ResourceType: "transaction", Outcome: Success, Details: map[string]string{}}
	record(t, o, sample(1), plain)

	var got []Event
	sent, err := o.Claim(context.Background(), 10, func(events []Event) (Result, error) {
		got = events
		return Result{Sent: []string{events[0].ID, events[1].ID}}, nil
	})
	if err != nil || sent != 2 {
		t.Fatalf("claim: sent=%d err=%v", sent, err)
	}
	if !reflect.DeepEqual(got, []Event{sample(1), plain}) {
		t.Errorf("claimed %+v", got)
	}
	if c := counts(t, o); c != [2]int64{0, 0} {
		t.Errorf("counts after sending = %v", c)
	}
}

func TestRecordRollsBackWithItsChange(t *testing.T) {
	o := newOutbox(t)
	boom := errors.New("change failed")
	err := pgx.BeginFunc(context.Background(), o.Pool, func(tx pgx.Tx) error {
		if err := Record(context.Background(), tx, sample(1)); err != nil {
			return err
		}
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
	if c := counts(t, o); c != [2]int64{0, 0} {
		t.Errorf("counts = %v, want nothing recorded", c)
	}
}

func TestClaimKeepsEventsWhenSendingFails(t *testing.T) {
	o := newOutbox(t)
	record(t, o, sample(1))
	down := errors.New("compliance-node unreachable")
	if _, err := o.Claim(context.Background(), 10, func([]Event) (Result, error) { return Result{}, down }); !errors.Is(err, down) {
		t.Fatalf("err = %v", err)
	}
	if c := counts(t, o); c != [2]int64{1, 0} {
		t.Errorf("counts = %v", c)
	}
}

func TestClaimMarksFailedEventsAndNeverClaimsThemAgain(t *testing.T) {
	o := newOutbox(t)
	record(t, o, sample(1), sample(2))
	_, err := o.Claim(context.Background(), 10, func(events []Event) (Result, error) {
		return Result{Sent: []string{events[0].ID}, Failed: map[string]string{events[1].ID: "events[0].action: Must look like resource.verb"}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if c := counts(t, o); c != [2]int64{0, 1} {
		t.Errorf("counts = %v", c)
	}
	var reason string
	if err := o.Pool.QueryRow(context.Background(), "SELECT error FROM audit_outbox WHERE failed_at IS NOT NULL").Scan(&reason); err != nil {
		t.Fatal(err)
	}
	if reason != "events[0].action: Must look like resource.verb" {
		t.Errorf("error column = %q", reason)
	}
	called := false
	if _, err := o.Claim(context.Background(), 10, func([]Event) (Result, error) { called = true; return Result{}, nil }); err != nil || called {
		t.Errorf("a failed event was claimed again (called=%v err=%v)", called, err)
	}
}

func TestClaimTakesTheOldestFirstUpToTheLimit(t *testing.T) {
	o := newOutbox(t)
	record(t, o, sample(3), sample(1), sample(2))
	var ids []string
	if _, err := o.Claim(context.Background(), 2, func(events []Event) (Result, error) {
		for _, e := range events {
			ids = append(ids, e.ID)
		}
		return Result{}, nil
	}); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(ids, []string{sample(1).ID, sample(2).ID}) {
		t.Errorf("claimed %v", ids)
	}
}

func TestTwoClaimsNeverShareEvents(t *testing.T) {
	o := newOutbox(t)
	record(t, o, sample(1), sample(2), sample(3), sample(4))
	started, release := make(chan []string), make(chan struct{})
	done := make(chan error)
	go func() {
		_, err := o.Claim(context.Background(), 2, func(events []Event) (Result, error) {
			ids := []string{events[0].ID, events[1].ID}
			started <- ids
			<-release
			return Result{Sent: ids}, nil
		})
		done <- err
	}()
	first := <-started

	var second []string
	if _, err := o.Claim(context.Background(), 10, func(events []Event) (Result, error) {
		for _, e := range events {
			second = append(second, e.ID)
		}
		return Result{Sent: second}, nil
	}); err != nil {
		t.Fatal(err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	for _, id := range second {
		if slices.Contains(first, id) {
			t.Fatalf("both relays claimed %s (first %v, second %v)", id, first, second)
		}
	}
	if len(second) != 2 {
		t.Errorf("second relay claimed %v, want the other two", second)
	}
	if c := counts(t, o); c != [2]int64{0, 0} {
		t.Errorf("counts = %v", c)
	}
}
```

- [ ] **Step 10: Run them to see them fail**

Run: `go test ./audit/`
Expected: FAIL — `undefined: PostgresOutbox`, `undefined: OutboxSchema`, `undefined: Record`.

- [ ] **Step 11: Write `audit/outbox.go`**

```go
package audit

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// OutboxSchema creates the outbox. Each service puts the same statements in its own migrations
// (transaction-go: migrations/00002_audit_outbox.sql); the kit's tests create the table from here.
const OutboxSchema = `CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;`

// Execer is what Record needs from a database transaction; pgx.Tx has it.
type Execer interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// Record adds e to the outbox through tx, so it commits or rolls back with the change it describes.
func Record(ctx context.Context, tx Execer, e Event) error {
	details := e.Details
	if details == nil {
		details = map[string]string{}
	}
	_, err := tx.Exec(ctx, `INSERT INTO audit_outbox
		(event_id, occurred_at, source, actor_id, role, action, resource_type, resource_id, outcome, details, request_id, correlation_id, trace_id)
		VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7, NULLIF($8, ''), $9, $10, NULLIF($11, ''), NULLIF($12, ''), NULLIF($13, ''))`,
		e.ID, e.OccurredAt, e.Source, e.ActorID, e.Role, e.Action, e.ResourceType, e.ResourceID, string(e.Outcome), details,
		e.RequestID, e.CorrelationID, e.TraceID)
	if err != nil {
		return fmt.Errorf("record audit event: %w", err)
	}
	return nil
}

// Result says what became of a claimed batch: Sent events leave the outbox; Failed events
// (event id → reason) stay, marked failed, and are never sent again.
type Result struct {
	Sent   []string
	Failed map[string]string
}

// PostgresOutbox is the audit_outbox table in the service's own database.
type PostgresOutbox struct {
	Pool *pgxpool.Pool
}

// Claim locks up to limit unsent events, oldest first, hands them to fn and applies its Result, all in
// one transaction. The rows stay locked while fn runs and other relays skip them (SKIP LOCKED), so no
// two relays send the same event. An error from fn rolls everything back.
func (o PostgresOutbox) Claim(ctx context.Context, limit int, fn func([]Event) (Result, error)) (int, error) {
	sent := 0
	err := pgx.BeginFunc(ctx, o.Pool, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT event_id::text, occurred_at, source, actor_id, coalesce(role, ''), action,
				resource_type, coalesce(resource_id, ''), outcome, details, coalesce(request_id, ''),
				coalesce(correlation_id, ''), coalesce(trace_id, '')
			FROM audit_outbox WHERE failed_at IS NULL
			ORDER BY occurred_at, event_id LIMIT $1 FOR UPDATE SKIP LOCKED`, limit)
		if err != nil {
			return err
		}
		events, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Event, error) {
			var e Event
			var outcome string
			err := row.Scan(&e.ID, &e.OccurredAt, &e.Source, &e.ActorID, &e.Role, &e.Action, &e.ResourceType, &e.ResourceID,
				&outcome, &e.Details, &e.RequestID, &e.CorrelationID, &e.TraceID)
			e.Outcome = Outcome(outcome)
			e.OccurredAt = e.OccurredAt.UTC()
			return e, err
		})
		if err != nil || len(events) == 0 {
			return err
		}
		result, err := fn(events)
		if err != nil {
			return err
		}
		if len(result.Sent) > 0 {
			if _, err := tx.Exec(ctx, `DELETE FROM audit_outbox WHERE event_id = ANY($1::uuid[])`, result.Sent); err != nil {
				return err
			}
		}
		for id, reason := range result.Failed {
			if _, err := tx.Exec(ctx, `UPDATE audit_outbox SET failed_at = now(), error = $2 WHERE event_id = $1`, id, reason); err != nil {
				return err
			}
		}
		sent = len(result.Sent)
		return nil
	})
	return sent, err
}

// Counts reports the events waiting to be sent and those compliance-node rejected.
func (o PostgresOutbox) Counts(ctx context.Context) (pending, failed int64, err error) {
	err = o.Pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE failed_at IS NULL), count(*) FILTER (WHERE failed_at IS NOT NULL)
		FROM audit_outbox`).Scan(&pending, &failed)
	return pending, failed, err
}
```

- [ ] **Step 12: Run the outbox tests to see them pass**

Run: `go test ./audit/ -v -run 'TestRecord|TestClaim|TestTwoClaims'`
Expected: PASS, 6 tests.

- [ ] **Step 13: Add the audit package to the kit's gate, and run the kit's checks**

In `platform/observability/go/package.json`, change the `test` script to:

```json
"test": "go test -coverprofile=coverage.out ./... && node ../../../tools/go-coverage-gate.mjs coverage.out 80 --critical audit=90 --integration db.go,outbox.go"
```

Run: `npm test -w @brokerflow/observability-go && npm run lint -w @brokerflow/observability-go`
Expected: PASS; the gate prints a `critical audit:` line at or above 90%.

- [ ] **Step 14: Commit**

```bash
git add platform/observability/go/thriftclient.go platform/observability/go/thriftclient_test.go platform/observability/go/audit/event.go platform/observability/go/audit/event_test.go platform/observability/go/audit/outbox.go platform/observability/go/audit/outbox_test.go platform/observability/go/go.mod platform/observability/go/go.sum platform/observability/go/package.json
git commit -m "feat(observability-go): audit events and a transactional outbox

audit.New fills the caller and ids from the RequestContext and span; audit.Record
writes the event in the change's own transaction; PostgresOutbox.Claim hands out
locked batches (FOR UPDATE SKIP LOCKED). Adds a traced Thrift HTTP client.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Go kit — the relay

**Files:**
- Create: `platform/observability/go/audit/relay.go`, `audit/relay_test.go`, `audit/thrift.go`, `audit/thrift_test.go`

**Interfaces:**
- Consumes: Task 4 (`Event`, `Result`, `PostgresOutbox`, `ThriftCaller`, `BinaryProtocol`); Task 1 Go bindings.
- Produces: `type Outbox interface{ Claim(...); Counts(...) }` (satisfied by `PostgresOutbox`); `type Sender interface{ Send(ctx, []Event) error }`; `type RejectedError struct{ Reason string }`; `NewRelay(outbox Outbox, sender Sender, log *slog.Logger, meter metric.Meter) (*Relay, error)` (nil `meter` uses the global one); `(*Relay).Run(ctx)`; `(*Relay).Once(ctx) (int, error)`; fields `Interval`, `MaxBackoff`, `BatchSize`; `type ThriftSender struct{ Caller *observability.ThriftCaller; Source string }`. Metrics: `audit_outbox_pending`, `audit_outbox_failed` (gauges), `audit_relay_errors` (counter; `audit_relay_errors_total` in Prometheus).

- [ ] **Step 1: Write the failing relay tests**

Create `platform/observability/go/audit/relay_test.go`:

```go
package audit

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"go.opentelemetry.io/otel/metric/noop"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

var errDown = errors.New("compliance-node unreachable")

// fakeOutbox keeps events in memory and applies Results like PostgresOutbox.
type fakeOutbox struct {
	mu        sync.Mutex
	pending   []Event
	failed    map[string]string
	countsErr error
}

func newFakeOutbox(n int) *fakeOutbox {
	o := &fakeOutbox{failed: map[string]string{}}
	for i := range n {
		o.pending = append(o.pending, Event{ID: fmt.Sprintf("e-%03d", i), Action: "milestone.complete"})
	}
	return o
}

func (o *fakeOutbox) Claim(_ context.Context, limit int, fn func([]Event) (Result, error)) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	n := min(limit, len(o.pending))
	if n == 0 {
		return 0, nil
	}
	result, err := fn(slices.Clone(o.pending[:n]))
	if err != nil {
		return 0, err
	}
	o.pending = slices.DeleteFunc(o.pending, func(e Event) bool {
		_, failed := result.Failed[e.ID]
		return slices.Contains(result.Sent, e.ID) || failed
	})
	maps.Copy(o.failed, result.Failed)
	return len(result.Sent), nil
}

func (o *fakeOutbox) Counts(context.Context) (int64, int64, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return int64(len(o.pending)), int64(len(o.failed)), o.countsErr
}

// fakeSender stores what it is sent. next scripts the first calls (nil: behave normally);
// events whose Action is in reject are refused as invalid.
type fakeSender struct {
	mu      sync.Mutex
	next    []error
	reject  map[string]string
	batches [][]Event
}

func (s *fakeSender) Send(_ context.Context, events []Event) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.next) > 0 {
		err := s.next[0]
		s.next = s.next[1:]
		if err != nil {
			return err
		}
	}
	for _, e := range events {
		if reason, ok := s.reject[e.Action]; ok {
			return &RejectedError{Reason: reason}
		}
	}
	s.batches = append(s.batches, slices.Clone(events))
	return nil
}

func newTestRelay(t *testing.T, o Outbox, s Sender, log *slog.Logger) *Relay {
	t.Helper()
	r, err := NewRelay(o, s, log, noop.NewMeterProvider().Meter("test"))
	if err != nil {
		t.Fatal(err)
	}
	r.jitter = func(d time.Duration) time.Duration { return d }
	return r
}

func sizes(batches [][]Event) []int {
	out := []int{}
	for _, b := range batches {
		out = append(out, len(b))
	}
	return out
}

func TestOnceSendsBatchesOfAtMostBatchSize(t *testing.T) {
	o, s := newFakeOutbox(250), &fakeSender{}
	r := newTestRelay(t, o, s, nil)
	for range 3 {
		if _, err := r.Once(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if got := sizes(s.batches); !slices.Equal(got, []int{100, 100, 50}) {
		t.Errorf("batch sizes = %v", got)
	}
	if len(o.pending) != 0 {
		t.Errorf("%d events left", len(o.pending))
	}
}

func TestOnceKeepsEventsWhenComplianceIsDown(t *testing.T) {
	o, s := newFakeOutbox(3), &fakeSender{next: []error{errDown}}
	r := newTestRelay(t, o, s, nil)
	if _, err := r.Once(context.Background()); !errors.Is(err, errDown) {
		t.Fatalf("err = %v", err)
	}
	if len(o.pending) != 3 {
		t.Fatalf("pending = %d, want 3", len(o.pending))
	}
	if sent, err := r.Once(context.Background()); err != nil || sent != 3 {
		t.Errorf("retry: sent=%d err=%v", sent, err)
	}
}

func TestOnceIsolatesRejectedEvents(t *testing.T) {
	o := newFakeOutbox(3)
	o.pending[1].Action = "Bad Action"
	s := &fakeSender{reject: map[string]string{"Bad Action": "events[0].action: Must look like resource.verb"}}
	var logs bytes.Buffer
	r := newTestRelay(t, o, s, slog.New(slog.NewJSONHandler(&logs, nil)))

	sent, err := r.Once(context.Background())
	if err != nil || sent != 2 {
		t.Fatalf("sent=%d err=%v", sent, err)
	}
	if got := sizes(s.batches); !slices.Equal(got, []int{1, 1}) {
		t.Errorf("batches = %v, want the two good events one by one", got)
	}
	if o.failed["e-001"] != "events[0].action: Must look like resource.verb" || len(o.pending) != 0 {
		t.Errorf("failed = %v, pending = %v", o.failed, o.pending)
	}
	if !strings.Contains(logs.String(), `"msg":"audit event rejected"`) || !strings.Contains(logs.String(), `"level":"ERROR"`) {
		t.Errorf("logs = %s", logs.String())
	}
}

func TestOnceGivesUpIsolatingWhenComplianceGoesAway(t *testing.T) {
	o := newFakeOutbox(2)
	o.pending[0].Action = "Bad Action"
	s := &fakeSender{next: []error{nil, nil, errDown}, reject: map[string]string{"Bad Action": "bad"}}
	r := newTestRelay(t, o, s, nil)
	if _, err := r.Once(context.Background()); !errors.Is(err, errDown) {
		t.Fatalf("err = %v", err)
	}
	if len(o.pending) != 2 || len(o.failed) != 0 {
		t.Errorf("pending = %d, failed = %v: nothing should change", len(o.pending), o.failed)
	}
}

func TestBackoffDoublesUpToTheMaximum(t *testing.T) {
	r := newTestRelay(t, newFakeOutbox(0), &fakeSender{}, nil)
	var got []time.Duration
	for failures := 1; failures <= 7; failures++ {
		got = append(got, r.backoff(failures))
	}
	want := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second, 30 * time.Second, 30 * time.Second}
	if !slices.Equal(got, want) {
		t.Errorf("backoff = %v", got)
	}
}

func TestEqualJitterStaysBetweenHalfAndAll(t *testing.T) {
	for range 1000 {
		if d := equalJitter(10 * time.Second); d < 5*time.Second || d > 10*time.Second {
			t.Fatalf("jitter = %v", d)
		}
	}
}

func TestRunBacksOffThenDrainsFullBatchesWithoutPausing(t *testing.T) {
	o, s := newFakeOutbox(150), &fakeSender{next: []error{errDown, errDown}}
	r := newTestRelay(t, o, s, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var waits []time.Duration
	r.sleep = func(_ context.Context, d time.Duration) bool {
		waits = append(waits, d)
		if len(waits) == 3 {
			cancel()
			return false
		}
		return true
	}
	r.Run(ctx)
	// Two failures (1 s, 2 s); then 100 sent and, at once, the other 50; then the normal 1 s pause.
	if want := []time.Duration{time.Second, 2 * time.Second, time.Second}; !slices.Equal(waits, want) {
		t.Errorf("waits = %v, want %v", waits, want)
	}
	if got := sizes(s.batches); !slices.Equal(got, []int{100, 50}) {
		t.Errorf("batches = %v", got)
	}
}

func TestRunStopsWhenTheContextEnds(t *testing.T) {
	r := newTestRelay(t, newFakeOutbox(0), &fakeSender{}, nil)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r.Run(ctx) // returns at once
	if sleepContext(ctx, time.Hour) {
		t.Error("sleepContext slept through a cancelled context")
	}
	if !sleepContext(context.Background(), time.Millisecond) {
		t.Error("sleepContext ended early")
	}
}

func TestRelayMetrics(t *testing.T) {
	reader := sdkmetric.NewManualReader()
	provider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	o := newFakeOutbox(3)
	o.failed["e-old"] = "bad"
	r, err := NewRelay(o, &fakeSender{next: []error{errDown}}, nil, provider.Meter("test"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.sleep = func(context.Context, time.Duration) bool { cancel(); return false }
	r.Run(ctx) // one failure, then stop

	var rm metricdata.ResourceMetrics
	if err := reader.Collect(context.Background(), &rm); err != nil {
		t.Fatal(err)
	}
	got := map[string]int64{}
	for _, scope := range rm.ScopeMetrics {
		for _, m := range scope.Metrics {
			switch data := m.Data.(type) {
			case metricdata.Gauge[int64]:
				got[m.Name] = data.DataPoints[0].Value
			case metricdata.Sum[int64]:
				got[m.Name] = data.DataPoints[0].Value
			}
		}
	}
	want := map[string]int64{"audit_outbox_pending": 3, "audit_outbox_failed": 1, "audit_relay_errors": 1}
	if !maps.Equal(got, want) {
		t.Errorf("metrics = %v, want %v", got, want)
	}

	o.countsErr = errors.New("database down")
	_ = reader.Collect(context.Background(), &rm) // the gauges skip a round; collection carries on
}
```

- [ ] **Step 2: Run them to see them fail**

Run: `go test ./audit/ -run 'TestOnce|TestBackoff|TestEqualJitter|TestRun|TestRelay'`
Expected: FAIL — `undefined: NewRelay`, `undefined: RejectedError`.

- [ ] **Step 3: Write `audit/relay.go`**

```go
package audit

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"time"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
	"go.opentelemetry.io/otel/trace"
)

// Outbox is where events wait for the relay. PostgresOutbox is the real one.
type Outbox interface {
	// Claim hands up to limit unsent events, oldest first, to fn and applies its Result. The events stay
	// locked while fn runs, so two relays never send the same event. An error from fn changes nothing.
	Claim(ctx context.Context, limit int, fn func([]Event) (Result, error)) (sent int, err error)
	// Counts reports unsent and rejected events.
	Counts(ctx context.Context) (pending, failed int64, err error)
}

// Sender delivers events to compliance-node. ThriftSender is the real one.
type Sender interface {
	Send(ctx context.Context, events []Event) error
}

// RejectedError means compliance-node refused the events as invalid: sending them again cannot succeed.
type RejectedError struct {
	Reason string
}

func (e *RejectedError) Error() string { return "audit events rejected: " + e.Reason }

// Relay moves events from the outbox to compliance-node (ADR-009). Delivery is at least once;
// compliance-node stores each event id once.
type Relay struct {
	Outbox     Outbox
	Sender     Sender
	Log        *slog.Logger
	Interval   time.Duration // the pause after a partial batch, and the first pause after a failure
	MaxBackoff time.Duration // the longest pause after failures in a row
	BatchSize  int

	errors metric.Int64Counter
	sleep  func(ctx context.Context, d time.Duration) bool
	jitter func(d time.Duration) time.Duration
}

// NewRelay returns a relay with the defaults (1 s, backing off up to 30 s, batches of 100) and
// registers its metrics. A nil meter uses the global meter provider.
func NewRelay(outbox Outbox, sender Sender, log *slog.Logger, meter metric.Meter) (*Relay, error) {
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	if meter == nil {
		meter = otel.Meter("brokerflow/audit")
	}
	r := &Relay{
		Outbox: outbox, Sender: sender, Log: log,
		Interval: time.Second, MaxBackoff: 30 * time.Second, BatchSize: 100,
		sleep: sleepContext, jitter: equalJitter,
	}
	var err error
	if r.errors, err = meter.Int64Counter("audit_relay_errors",
		metric.WithDescription("Failed attempts to hand audit events to compliance-node.")); err != nil {
		return nil, err
	}
	pending, err := meter.Int64ObservableGauge("audit_outbox_pending", metric.WithDescription("Audit events waiting in the outbox."))
	if err != nil {
		return nil, err
	}
	failed, err := meter.Int64ObservableGauge("audit_outbox_failed",
		metric.WithDescription("Audit events compliance-node rejected; see the outbox's error column."))
	if err != nil {
		return nil, err
	}
	_, err = meter.RegisterCallback(func(ctx context.Context, o metric.Observer) error {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		p, f, err := outbox.Counts(ctx)
		if err != nil {
			return err
		}
		o.ObserveInt64(pending, p)
		o.ObserveInt64(failed, f)
		return nil
	}, pending, failed)
	if err != nil {
		return nil, err
	}
	return r, nil
}

// Run relays until ctx ends. A full batch is followed at once by the next one.
func (r *Relay) Run(ctx context.Context) {
	failures := 0
	for {
		sent, err := r.Once(ctx)
		wait := r.Interval
		switch {
		case ctx.Err() != nil:
			return
		case err != nil:
			failures++
			r.errors.Add(ctx, 1)
			wait = r.backoff(failures)
			r.Log.WarnContext(ctx, "audit relay failed", slog.String("error", err.Error()), slog.Duration("retry_in", wait))
		case sent == r.BatchSize:
			failures = 0
			continue
		default:
			failures = 0
		}
		if !r.sleep(ctx, wait) {
			return
		}
	}
}

// Once relays one batch. If compliance-node rejects it, the events are sent one by one: rejected ones
// are marked failed and logged, the rest are stored. Any other error leaves the batch as it was.
func (r *Relay) Once(ctx context.Context) (int, error) {
	return r.Outbox.Claim(ctx, r.BatchSize, func(events []Event) (Result, error) {
		ctx, span := otel.Tracer("brokerflow/audit").Start(ctx, "audit relay",
			trace.WithAttributes(attribute.Int("audit.events", len(events))))
		defer span.End()

		var rejected *RejectedError
		err := r.Sender.Send(ctx, events)
		if err == nil {
			return Result{Sent: ids(events)}, nil
		}
		if !errors.As(err, &rejected) {
			return Result{}, err
		}
		result := Result{Failed: map[string]string{}}
		for _, e := range events {
			err := r.Sender.Send(ctx, []Event{e})
			switch {
			case err == nil:
				result.Sent = append(result.Sent, e.ID)
			case errors.As(err, &rejected):
				result.Failed[e.ID] = rejected.Reason
				r.Log.ErrorContext(ctx, "audit event rejected", slog.String("event_id", e.ID), slog.String("action", e.Action),
					slog.String("source", e.Source), slog.String("reason", rejected.Reason))
			default:
				return Result{}, err // compliance-node went away: keep the whole batch for later
			}
		}
		return result, nil
	})
}

// backoff is the pause after failures in a row: Interval, doubling each time, up to MaxBackoff, with jitter.
func (r *Relay) backoff(failures int) time.Duration {
	d := r.Interval
	for i := 1; i < failures && d < r.MaxBackoff; i++ {
		d *= 2
	}
	return r.jitter(min(d, r.MaxBackoff))
}

// equalJitter spreads the retries of several replicas: a random pause between d/2 and d.
func equalJitter(d time.Duration) time.Duration {
	half := d / 2
	return half + rand.N(half+1) // #nosec G404 -- retry jitter, not a secret
}

func sleepContext(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func ids(events []Event) []string {
	out := make([]string, len(events))
	for i, e := range events {
		out[i] = e.ID
	}
	return out
}
```

- [ ] **Step 4: Run the relay tests to see them pass**

Run: `go test ./audit/ -run 'TestOnce|TestBackoff|TestEqualJitter|TestRun|TestRelay' -v`
Expected: PASS, 9 tests.

- [ ] **Step 5: Write the failing Thrift sender tests**

Create `platform/observability/go/audit/thrift_test.go`:

```go
package audit

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/compliance"
	"brokerflow/platform/observability"
)

type fakeCompliance struct {
	rc      *common.RequestContext
	got     []*compliance.AuditEvent
	invalid *common.ValidationError
}

var _ compliance.ComplianceService = (*fakeCompliance)(nil)

func (f *fakeCompliance) Health(context.Context) (*common.HealthStatus, error) {
	return &common.HealthStatus{Service: "compliance-node", Version: "test", State: common.HealthState_OK, Checks: map[string]string{}}, nil
}

func (f *fakeCompliance) RecordAuditEvents(_ context.Context, rc *common.RequestContext, events []*compliance.AuditEvent) error {
	f.rc, f.got = rc, events
	if f.invalid != nil {
		return f.invalid
	}
	return nil
}

func (f *fakeCompliance) ListAuditEvents(context.Context, *common.RequestContext, *compliance.AuditFilter, *common.PageRequest) (*compliance.AuditPage, error) {
	return &compliance.AuditPage{Items: []*compliance.AuditEvent{}, Page: &common.PageInfo{}}, nil
}

func serve(t *testing.T, fake *fakeCompliance) (string, *http.Header) {
	t.Helper()
	var header http.Header
	h := observability.NewHandler(observability.Options{Name: "compliance-node", Version: "test", Processor: compliance.NewComplianceServiceProcessor(fake)})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header = r.Header.Clone()
		h.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	return srv.URL + "/thrift", &header
}

func TestThriftSenderSendsAsTheService(t *testing.T) {
	fake := &fakeCompliance{}
	url, header := serve(t, fake)
	sender := ThriftSender{Caller: observability.NewThriftCaller(url, time.Second), Source: "transaction-go"}
	e := Event{ID: "00000000-0000-4000-8000-000000000001", OccurredAt: time.Date(2027, 1, 5, 10, 0, 0, 123456000, time.UTC),
		Source: "transaction-go", ActorID: "u-coordinator", Action: "transaction.create", ResourceType: "transaction",
		ResourceID: "t-1", Outcome: Denied, Details: map[string]string{"office": "Downtown"}, RequestID: "req-1"}

	if err := sender.Send(observability.WithRequestID(context.Background(), "relay-1"), []Event{e}); err != nil {
		t.Fatal(err)
	}
	if fake.rc.UserId != "transaction-go" || fake.rc.Role != "service" || fake.rc.RequestId == "" {
		t.Errorf("rc = %+v", fake.rc)
	}
	got := fake.got[0]
	if got.EventId != e.ID || got.OccurredAt != "2027-01-05T10:00:00.123456Z" || got.Outcome != compliance.AuditOutcome_DENIED ||
		got.GetResourceId() != "t-1" || got.Role != nil || got.GetRequestId() != "req-1" || got.TraceId != nil || got.Details["office"] != "Downtown" {
		t.Errorf("sent %+v", got)
	}
	if header.Get("X-Request-Id") != "relay-1" {
		t.Errorf("X-Request-Id = %q", header.Get("X-Request-Id"))
	}
}

func TestThriftSenderTurnsValidationErrorsIntoRejections(t *testing.T) {
	fake := &fakeCompliance{invalid: &common.ValidationError{Message: "Audit request is invalid",
		Fields: []*common.FieldError{{Field: "events[0].action", Message: "Must look like resource.verb"}}}}
	url, _ := serve(t, fake)
	err := ThriftSender{Caller: observability.NewThriftCaller(url, time.Second), Source: "transaction-go"}.Send(context.Background(), []Event{{ID: "x"}})
	var rejected *RejectedError
	if !errors.As(err, &rejected) || rejected.Reason != "Audit request is invalid; events[0].action: Must look like resource.verb" {
		t.Errorf("err = %v", err)
	}
}

func TestThriftSenderReportsAnUnreachableService(t *testing.T) {
	err := ThriftSender{Caller: observability.NewThriftCaller("http://127.0.0.1:1/thrift", time.Second)}.Send(context.Background(), []Event{{ID: "x"}})
	var rejected *RejectedError
	if err == nil || errors.As(err, &rejected) {
		t.Errorf("err = %v, want a plain error", err)
	}
}
```

- [ ] **Step 6: Run them to see them fail**

Run: `go test ./audit/ -run TestThriftSender`
Expected: FAIL — `undefined: ThriftSender`.

- [ ] **Step 7: Write `audit/thrift.go`**

```go
package audit

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"brokerflow/contracts/gen/common"
	"brokerflow/contracts/gen/compliance"
	"brokerflow/platform/observability"
)

// ThriftSender sends events to compliance-node's recordAuditEvents.
type ThriftSender struct {
	Caller *observability.ThriftCaller
	Source string // the calling service, sent as the RequestContext user
}

func (s ThriftSender) Send(ctx context.Context, events []Event) error {
	trans, err := s.Caller.Transport(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = trans.Close() }()
	rc := &common.RequestContext{RequestId: uuid.NewString(), UserId: s.Source, Role: "service"}
	err = compliance.NewComplianceServiceClientFactory(trans, observability.BinaryProtocol).RecordAuditEvents(ctx, rc, toThrift(events))
	var invalid *common.ValidationError
	if errors.As(err, &invalid) {
		return &RejectedError{Reason: describe(invalid)}
	}
	return err
}

var thriftOutcomes = map[Outcome]compliance.AuditOutcome{
	Success: compliance.AuditOutcome_SUCCESS,
	Denied:  compliance.AuditOutcome_DENIED,
	Failure: compliance.AuditOutcome_FAILURE,
}

func toThrift(events []Event) []*compliance.AuditEvent {
	out := make([]*compliance.AuditEvent, len(events))
	for i, e := range events {
		out[i] = &compliance.AuditEvent{
			EventId: e.ID, OccurredAt: e.OccurredAt.UTC().Format(time.RFC3339Nano), Source: e.Source, ActorId: e.ActorID,
			Role: optional(e.Role), Action: e.Action, ResourceType: e.ResourceType, ResourceId: optional(e.ResourceID),
			Outcome: thriftOutcomes[e.Outcome], Details: e.Details, RequestId: optional(e.RequestID),
			CorrelationId: optional(e.CorrelationID), TraceId: optional(e.TraceID),
		}
	}
	return out
}

func describe(invalid *common.ValidationError) string {
	parts := []string{invalid.Message}
	for _, f := range invalid.Fields {
		parts = append(parts, f.Field+": "+f.Message)
	}
	return strings.Join(parts, "; ")
}

func optional(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
```

- [ ] **Step 8: Run the kit's checks**

Run: `go test ./audit/ -v -run TestThriftSender && npm test -w @brokerflow/observability-go && npm run lint -w @brokerflow/observability-go`
Expected: PASS; `critical audit:` at or above 90%; gosec quiet (the jitter line carries `#nosec G404`).

- [ ] **Step 9: Commit**

```bash
git add platform/observability/go/audit/relay.go platform/observability/go/audit/relay_test.go platform/observability/go/audit/thrift.go platform/observability/go/audit/thrift_test.go
git commit -m "feat(observability-go): relay audit events to compliance-node

Every second, or at once after a full batch, the relay sends up to 100 outbox
events over Thrift and deletes them once stored. It backs off 1 s to 30 s with
jitter, isolates events compliance-node rejects, and exports
audit_outbox_pending, audit_outbox_failed and audit_relay_errors.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: transaction-go — record changes in the outbox

**Files:**
- Create: `services/transaction-go/migrations/00002_audit_outbox.sql`
- Modify: `internal/store/store.go`, `internal/store/memory.go`, `internal/store/postgres.go`, `internal/store/contract_test.go`, `internal/store/postgres_test.go`, `internal/handler/handler.go`, `internal/handler/handler_test.go`, `cmd/transaction-go/main.go`, `go.mod`, `go.sum`, `compose.yaml`

**Interfaces:**
- Consumes: Tasks 4–5 (`audit.Event`, `audit.New`, `audit.Record`, `audit.PostgresOutbox`, `audit.NewRelay`, `audit.ThriftSender`, `observability.NewThriftCaller`).
- Produces: `Store.CreateTransaction(ctx, d domain.Transaction, requestID string, event audit.Event) (domain.Transaction, bool, error)` (records `event` only when it creates the row); `Store.UpdateTransaction(ctx, scope Scope, id string, fn func(*domain.Transaction) (*audit.Event, error)) (domain.Transaction, error)` (nil event: nothing changed, nothing saved); `(*Memory).AuditEvents() []audit.Event`.

- [ ] **Step 1: Write the outbox migration**

Create `services/transaction-go/migrations/00002_audit_outbox.sql`:

```sql
-- +goose Up
-- Audit events wait here until audit.Relay hands them to compliance-node (ADR-009).
-- The same statements as audit.OutboxSchema in the Go kit; the store tests read this table through the kit.
CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;

-- +goose Down
DROP TABLE audit_outbox;
```

- [ ] **Step 2: Write the failing store contract tests**

In `internal/store/contract_test.go`:

1. Change the signature and add imports (`"brokerflow/contracts/gen/common"`, `"brokerflow/platform/observability/audit"`):

```go
// runStoreContract exercises any Store implementation with the same expectations.
// newStore also returns a reader for the audit events the store has recorded.
func runStoreContract(t *testing.T, newStore func(t *testing.T) (Store, func() []audit.Event)) {
```

2. Below `newTransaction`, add the event helpers:

```go
	caller := &common.RequestContext{RequestId: "req", UserId: "coord-1", Role: "coordinator"}
	createdEvent := func(d domain.Transaction) audit.Event {
		return audit.New(ctx, caller, time.Now(), audit.Event{Source: "transaction-go", Action: "transaction.create",
			ResourceType: "transaction", ResourceID: d.ID})
	}
	changedEvent := func(d *domain.Transaction) *audit.Event {
		e := audit.New(ctx, caller, time.Now(), audit.Event{Source: "transaction-go", Action: "milestone.complete",
			ResourceType: "transaction", ResourceID: d.ID})
		return &e
	}
```

3. Update the existing subtests mechanically:
   - `s := newStore(t)` becomes `s, _ := newStore(t)`.
   - Every `s.CreateTransaction(ctx, X, REQ)` becomes `s.CreateTransaction(ctx, X, REQ, createdEvent(X))`. Where `X` is an inline call such as `newTransaction("2 Main St", …)`, assign it to a variable first (`in := newTransaction(...)`) and pass `in` twice.
   - In `UpdateTransaction` closures: the signature becomes `func(d *domain.Transaction) (*audit.Event, error)`; `return true, nil` becomes `return changedEvent(d), nil`; `return false, nil` becomes `return nil, nil`; `return false, err` (or a literal error) becomes `return nil, err`.

4. Add these subtests at the end of `runStoreContract`:

```go
	t.Run("create records its audit event with the new row", func(t *testing.T) {
		s, events := newStore(t)
		in := newTransaction("7 Audit St", "Downtown", time.Now())
		if _, _, err := s.CreateTransaction(ctx, in, "req-audit", createdEvent(in)); err != nil {
			t.Fatal(err)
		}
		got := events()
		if len(got) != 1 || got[0].Action != "transaction.create" || got[0].ResourceID != in.ID || got[0].ActorID != "coord-1" {
			t.Fatalf("events = %+v", got)
		}
	})

	t.Run("a repeated request id records no second event", func(t *testing.T) {
		s, events := newStore(t)
		first := newTransaction("8 Audit St", "Downtown", time.Now())
		again := newTransaction("8 Audit St", "Downtown", time.Now())
		for _, in := range []domain.Transaction{first, again} {
			if _, _, err := s.CreateTransaction(ctx, in, "req-same", createdEvent(in)); err != nil {
				t.Fatal(err)
			}
		}
		if got := events(); len(got) != 1 || got[0].ResourceID != first.ID {
			t.Fatalf("events = %+v", got)
		}
	})

	t.Run("update records the event fn returns, and none when nothing changes or fn fails", func(t *testing.T) {
		s, events := newStore(t)
		in := newTransaction("9 Audit St", "Downtown", time.Now())
		if _, _, err := s.CreateTransaction(ctx, in, "", createdEvent(in)); err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateTransaction(ctx, All, in.ID, func(d *domain.Transaction) (*audit.Event, error) {
			d.Milestones[0].Status = domain.Done
			return changedEvent(d), nil
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := s.UpdateTransaction(ctx, All, in.ID, func(*domain.Transaction) (*audit.Event, error) { return nil, nil }); err != nil {
			t.Fatal(err)
		}
		boom := errors.New("dependencies open")
		if _, err := s.UpdateTransaction(ctx, All, in.ID, func(d *domain.Transaction) (*audit.Event, error) {
			return changedEvent(d), boom
		}); !errors.Is(err, boom) {
			t.Fatalf("err = %v", err)
		}
		got := events()
		if len(got) != 2 || got[1].Action != "milestone.complete" {
			t.Fatalf("events = %+v", got)
		}
	})
```

At the end of `contract_test.go`, the memory store's contract call (`runStoreContract(t, func(*testing.T) Store { return NewMemory() })`) becomes:

```go
	runStoreContract(t, func(*testing.T) (Store, func() []audit.Event) {
		m := NewMemory()
		return m, m.AuditEvents
	})
```

In `internal/store/postgres_test.go`, the factory returns the store and a reader that looks at the outbox through the kit without deleting anything (this also proves the migration matches `audit.OutboxSchema`):

```go
	runStoreContract(t, func(t *testing.T) (Store, func() []audit.Event) {
		// … the existing schema, migration and pool setup, unchanged …
		events := func() []audit.Event {
			var got []audit.Event
			if _, err := (audit.PostgresOutbox{Pool: pool}).Claim(ctx, 1000, func(e []audit.Event) (audit.Result, error) {
				got = e
				return audit.Result{}, nil
			}); err != nil {
				t.Fatal(err)
			}
			return got
		}
		return NewPostgres(pool), events
	})
```

(Keep the existing body; replace its final `return NewPostgres(pool)` with the lines above.)

- [ ] **Step 3: Run them to see them fail**

Run: `source "<env.sh>" && cd services/transaction-go && go test ./internal/store/`
Expected: FAIL to compile — `too many arguments in call to s.CreateTransaction`, `(*Memory).AuditEvents undefined`.

- [ ] **Step 4: Change the store**

`internal/store/store.go` — import `"brokerflow/platform/observability/audit"` and change the two methods of `Store`:

```go
	// CreateTransaction stores d and, only when it creates the row, event in the same transaction.
	// A requestID already used returns the existing transaction with existed = true and records nothing.
	CreateTransaction(ctx context.Context, d domain.Transaction, requestID string, event audit.Event) (created domain.Transaction, existed bool, err error)
	// UpdateTransaction loads the transaction within scope and lets fn change it. fn returns the change's
	// audit event, or nil when nothing changed; the change and its event are saved in one transaction.
	UpdateTransaction(ctx context.Context, scope Scope, id string, fn func(*domain.Transaction) (*audit.Event, error)) (domain.Transaction, error)
```

`internal/store/memory.go` — add `events []audit.Event` to `Memory`, then:

```go
func (m *Memory) CreateTransaction(_ context.Context, d domain.Transaction, requestID string, event audit.Event) (domain.Transaction, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.byRequest[requestID]; ok && requestID != "" {
		return clone(m.transactions[id]), true, nil
	}
	m.transactions[d.ID] = clone(d)
	m.order = append(m.order, d.ID)
	if requestID != "" {
		m.byRequest[requestID] = d.ID
	}
	m.events = append(m.events, event)
	return clone(d), false, nil
}
```

and in `UpdateTransaction`, change the parameter to `fn func(*domain.Transaction) (*audit.Event, error)` and replace `changed, err := fn(&d)` / `if changed {` with:

```go
	event, err := fn(&d)
	if err != nil {
		return domain.Transaction{}, err
	}
	if event != nil {
		m.transactions[id] = clone(d)
		m.events = append(m.events, *event)
	}
	return clone(d), nil
```

(keep whatever the existing `if changed` block saved — it becomes the body of `if event != nil`), and add:

```go
// AuditEvents returns the audit events recorded so far (tests).
func (m *Memory) AuditEvents() []audit.Event {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.events)
}
```

`internal/store/postgres.go` — `CreateTransaction` takes `event audit.Event`; inside its `pgx.BeginFunc`, replace the final `return nil` (after the milestone inserts) with `return audit.Record(ctx, tx, event)`. In `UpdateTransaction`, take the new `fn` type and replace

```go
		changed, err := fn(&d)
		if err != nil {
			return err
		}
		result = d
		if !changed {
			return nil
		}
```

with

```go
		event, err := fn(&d)
		if err != nil {
			return err
		}
		result = d
		if event == nil {
			return nil
		}
```

and the closure's final `return nil` (after the milestone updates) with `return audit.Record(ctx, tx, *event)`.

- [ ] **Step 5: Run the store tests to see them pass**

Run: `go test ./internal/store/ -v -run 'TestMemory|TestPostgres'`
Expected: PASS, including the three new subtests for both stores.

- [ ] **Step 6: Write the failing handler test**

In `internal/handler/handler_test.go`, split `newClient` so a test can keep the store:

```go
// newClient serves the handler over real HTTP and returns a generated Thrift client (contract round-trip).
func newClient(t *testing.T) *transaction.TransactionServiceClient {
	return newClientWith(t, store.NewMemory())
}

func newClientWith(t *testing.T, s store.Store) *transaction.TransactionServiceClient {
	t.Helper()
	opts := &observability.Options{Name: "transaction-go", Version: "test"}
	opts.Processor = transaction.NewTransactionServiceProcessor(New(s, opts, func() time.Time { return today }, nil))
	srv := httptest.NewServer(observability.NewHandler(*opts))
	t.Cleanup(srv.Close)
	trans, err := thrift.NewTHttpClient(srv.URL + "/thrift")
	if err != nil {
		t.Fatal(err)
	}
	return transaction.NewTransactionServiceClientFactory(trans, thrift.NewTBinaryProtocolFactoryConf(nil))
}
```

and add:

```go
func TestChangesRecordAuditEvents(t *testing.T) {
	ctx := context.Background()
	mem := store.NewMemory()
	client := newClientWith(t, mem)

	created, err := client.CreateTransaction(ctx, rc("r-audit"), validRequest())
	if err != nil {
		t.Fatal(err)
	}
	first := created.Milestones[0] // earnest money: no dependencies
	evidence := "Receipt 42"
	if _, err := client.CompleteMilestone(ctx, rc("r-2"), &transaction.CompleteMilestoneRequest{
		TransactionId: created.Id, MilestoneId: first.Id, Evidence: &evidence}); err != nil {
		t.Fatal(err)
	}
	closing := created.Milestones[5]
	if _, err := client.CompleteMilestone(ctx, rc("r-3"), &transaction.CompleteMilestoneRequest{
		TransactionId: created.Id, MilestoneId: closing.Id}); err == nil {
		t.Fatal("closing should wait on the other milestones")
	}

	events := mem.AuditEvents()
	if len(events) != 2 {
		t.Fatalf("events = %+v, want create and one completion (the refused one rolls back)", events)
	}
	create, complete := events[0], events[1]
	if create.Action != "transaction.create" || create.Source != "transaction-go" || create.ResourceType != "transaction" ||
		create.ResourceID != created.Id || create.ActorID != "coord-1" || create.Role != "coordinator" || create.RequestID != "r-audit" ||
		create.Details["address"] != "12 Harbour St" || create.Details["office"] != "Downtown" {
		t.Errorf("create event = %+v", create)
	}
	if complete.Action != "milestone.complete" || complete.ResourceID != created.Id || complete.Details["milestoneId"] != first.Id ||
		complete.Details["milestone"] != first.Title || complete.Details["evidence"] != "Receipt 42" || !complete.OccurredAt.Equal(today) {
		t.Errorf("complete event = %+v", complete)
	}
}
```

- [ ] **Step 7: Run it to see it fail**

Run: `go test ./internal/handler/ -run TestChangesRecordAuditEvents`
Expected: FAIL to compile — the handler still calls the old store signatures.

- [ ] **Step 8: Record the events in the handler**

In `internal/handler/handler.go`, import `"brokerflow/platform/observability/audit"`. In `CreateTransaction`, replace the store call with:

```go
	event := audit.New(ctx, rc, now, audit.Event{
		Source: h.opts.Name, Action: "transaction.create", ResourceType: "transaction", ResourceID: d.ID,
		Details: map[string]string{"address": d.PropertyAddress, "office": d.Office},
	})
	created, existed, err := h.store.CreateTransaction(ctx, d, requestID(rc), event)
```

In `CompleteMilestone`, replace the `UpdateTransaction` call with:

```go
	updated, err := h.store.UpdateTransaction(ctx, scope, req.TransactionId, func(d *domain.Transaction) (*audit.Event, error) {
		changed, err := domain.CompleteMilestone(d, req.MilestoneId, userID(rc), evidence, now)
		if err != nil || !changed {
			return nil, err
		}
		event := audit.New(ctx, rc, now, audit.Event{
			Source: h.opts.Name, Action: "milestone.complete", ResourceType: "transaction", ResourceID: d.ID,
			Details: milestoneDetails(d, req.MilestoneId),
		})
		return &event, nil
	})
```

and add, next to `userID`:

```go
// milestoneDetails names a completed milestone and its evidence for the audit trail.
func milestoneDetails(d *domain.Transaction, milestoneID string) map[string]string {
	details := map[string]string{"milestoneId": milestoneID}
	for _, m := range d.Milestones {
		if m.ID == milestoneID {
			details["milestone"] = m.Title
			if m.Evidence != "" {
				details["evidence"] = m.Evidence
			}
		}
	}
	return details
}
```

- [ ] **Step 9: Start the relay in `main.go` and point it at compliance-node**

In `cmd/transaction-go/main.go`, import `"brokerflow/platform/observability/audit"`, and before `opts := &observability.Options{` add:

```go
	// Audit events wait in the outbox until compliance-node has them (ADR-009), so this service
	// stays ready while compliance-node is down.
	caller := observability.NewThriftCaller(observability.EnvString("COMPLIANCE_NODE_URL", "http://compliance-node:9102/thrift"), 5*time.Second)
	relay, err := audit.NewRelay(audit.PostgresOutbox{Pool: pool}, audit.ThriftSender{Caller: caller, Source: serviceName}, log, nil)
	if err != nil {
		return err
	}
	go relay.Run(ctx)
```

In `compose.yaml`, under `transaction-go.environment`, add after `DATABASE_URL`:

```yaml
      COMPLIANCE_NODE_URL: http://compliance-node:9102/thrift
```

Run: `go mod tidy`
Expected: `go.mod` and `go.sum` pick up the kit's new direct dependencies; no download.

- [ ] **Step 10: Run the service's checks**

Run: `npm test -w @brokerflow/transaction-go && npm run lint -w @brokerflow/transaction-go`
Expected: PASS; overall ≥ 80%, `internal/domain` ≥ 90%.

- [ ] **Step 11: Commit**

```bash
git add services/transaction-go/migrations/00002_audit_outbox.sql services/transaction-go/internal services/transaction-go/cmd/transaction-go/main.go services/transaction-go/go.mod services/transaction-go/go.sum compose.yaml
git commit -m "feat(transaction-go): record changes in an audit outbox

Creating a transaction and completing a milestone write their audit event in the
same database transaction; a change that rolls back records nothing. The kit's
relay sends the outbox to compliance-node.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Gateway — send its own events to compliance-node

**Files:**
- Create: `platform/observability/node/src/log.test.ts`, `platform/gateway/src/audit-queue.ts`, `src/audit-queue.test.ts`, `src/audit.test.ts`, `src/mappers/audit.ts`
- Modify: `platform/observability/node/src/log.ts`, `src/telemetry.ts`, `src/telemetry.test.ts`, `src/index.ts`; `platform/gateway/src/audit.ts`, `src/app.ts`, `src/main.ts`, `src/clients.ts`, `src/middleware/auth.ts`, `src/routes/auth.ts`, `src/routes/transactions.ts`, `src/test-helpers.ts`, `src/auth.test.ts`, `src/permissions.test.ts`, `src/transactions.test.ts`

**Interfaces:**
- Consumes: Task 1 Node bindings; Task 3 compliance-node.
- Produces (Node kit): `currentTraceId(ctx?: Context): string | undefined`; `createCounter(name: string, description: string): { add(value: number): void }`.
- Produces (gateway): `type AuditOutcome = "success" | "denied" | "failure"`; `interface AuditRecord { eventId; occurredAt; source: "gateway"; actorId; role?; action; resourceType; resourceId?; outcome; details?; requestId?; correlationId?; traceId? }`; `interface AuditInput { action; outcome; resourceType; resourceId?; details?; actor? }`; `type Audit = (ctx, input: AuditInput) => void`; `createAudit(record: (e: AuditRecord) => void, now?: () => number): Audit`; `audited(ctx, audit, target: Omit<AuditInput, "outcome" | "actor">, run: () => Promise<void>)`; `class AuditQueue { push(e); idle(); close(timeoutMs?) }`; `class AuditRejected extends Error`; `complianceSender(clients): (events: AuditRecord[]) => Promise<void>`; `toThriftAuditEvent(record)`; `type ResourceOf`, `transactionResource`, `requirePermission(permission, audit, resourceOf?)`; `ServiceClients.compliance.{recordAuditEvents, listAuditEvents}`; `AppDeps.recordAudit: (event: AuditRecord) => void` (required); test helpers `makeApp().audits()`, `sampleAuditEvent()`.

- [ ] **Step 1: Write the failing Node kit tests**

Create `platform/observability/node/src/log.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import { ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { currentTraceId } from "./log.js";

describe("currentTraceId", () => {
  it("is undefined outside a span", () => {
    expect(currentTraceId()).toBeUndefined();
  });

  it("reads the span in the given context", () => {
    const span = trace.wrapSpanContext({ traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", traceFlags: 1 });
    expect(currentTraceId(trace.setSpan(ROOT_CONTEXT, span))).toBe("0af7651916cd43dd8448eb211c80319c");
  });
});
```

In `src/telemetry.test.ts`, add `createCounter` to the import from `./telemetry.js` and this test:

```ts
it("creates counters that are safe to use before telemetry starts", () => {
  expect(() => createCounter("test_counter", "A counter for this test.").add(1)).not.toThrow();
});
```

Run: `cd platform/observability/node && NODE_OPTIONS=--experimental-vm-modules npx jest src/log.test.ts src/telemetry.test.ts`
Expected: FAIL — `currentTraceId` and `createCounter` are not exported.

- [ ] **Step 2: Add the two helpers to the Node kit**

In `src/log.ts`, extend the `@opentelemetry/api` import to `import { context, isSpanContextValid, trace, type Context } from "@opentelemetry/api";` and add:

```ts
/** The trace id of the span active in ctx, if any: audit events carry it so the trail links to traces. */
export function currentTraceId(ctx: Context = context.active()): string | undefined {
  const spanContext = trace.getSpanContext(ctx);
  return spanContext && isSpanContextValid(spanContext) ? spanContext.traceId : undefined;
}
```

In `src/telemetry.ts` (which already imports `metrics` from `@opentelemetry/api`), add:

```ts
/**
 * A counter on the global meter provider. Create it after telemetry starts (the --import preload runs
 * startTelemetry before the app loads); before that, and with telemetry off, it counts nothing.
 */
export function createCounter(name: string, description: string): { add(value: number): void } {
  const counter = metrics.getMeter("brokerflow").createCounter(name, { description });
  return { add: (value) => counter.add(value) };
}
```

In `src/index.ts`, export them:

```ts
export { createLogger, currentTraceId, logMixin, type Logger } from "./log.js";
export { createCounter, isHealthProbe, shutdownTelemetry, startTelemetry, type Telemetry, type TelemetryOptions } from "./telemetry.js";
```

Run: `npm test -w @brokerflow/observability && npm run build -w @brokerflow/observability`
Expected: PASS; `dist/` rebuilt (the gateway imports the kit from `dist/`).

- [ ] **Step 3: Write the failing gateway tests for recording events**

Create `platform/gateway/src/audit.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import type { Context } from "koa";
import { common } from "@brokerflow/contracts";
import { audited, createAudit, type AuditRecord } from "./audit.js";
import type { User } from "./auth/users.js";

// Local users: test-helpers imports the whole app, which is rewired only in Step 7.
const finance: User = { id: "u-finance", username: "finance", name: "Avery Finance", email: "finance@brokerflow.example", role: "finance" };
const coordinator: User = { ...finance, id: "u-coordinator", username: "coordinator", name: "Casey Coordinator", role: "coordinator" };

const ctxFor = (user?: User) => ({ state: { user, requestId: "r-1", correlationId: "c-1" } }) as unknown as Context;

function recorder() {
  const records: AuditRecord[] = [];
  const audit = createAudit((r) => void records.push(r), () => Date.parse("2027-01-05T10:00:00Z"));
  return { records, audit };
}

describe("createAudit", () => {
  it("records the signed-in user, the ids and the time", () => {
    const { records, audit } = recorder();
    audit(ctxFor(finance), { action: "transaction.create", outcome: "denied", resourceType: "transaction" });
    expect(records).toEqual([
      {
        eventId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        occurredAt: "2027-01-05T10:00:00.000Z",
        source: "gateway",
        actorId: "u-finance",
        role: "finance",
        action: "transaction.create",
        resourceType: "transaction",
        outcome: "denied",
        requestId: "r-1",
        correlationId: "c-1",
      },
    ]);
  });

  it("uses the actor it is given before sign-in, and anonymous otherwise", () => {
    const { records, audit } = recorder();
    audit(ctxFor(), { actor: "u-agent", action: "auth.logout", outcome: "success", resourceType: "session" });
    audit(ctxFor(), { action: "auth.login", outcome: "failure", resourceType: "session", details: { username: "nobody" } });
    expect(records.map((r) => r.actorId)).toEqual(["u-agent", "anonymous"]);
    expect(records[1]!.details).toEqual({ username: "nobody" });
  });
});

describe("audited", () => {
  it("records nothing when the change succeeds: the service records it", async () => {
    const { records, audit } = recorder();
    await audited(ctxFor(coordinator), audit, { action: "transaction.create", resourceType: "transaction" }, async () => {});
    expect(records).toEqual([]);
  });

  it("records a failure with the status it answered, and rethrows", async () => {
    const { records, audit } = recorder();
    const err = new common.NotFound({ message: "transaction t-1 not found" });
    const target = { action: "milestone.complete", resourceType: "transaction", resourceId: "t-1", details: { milestoneId: "m-1" } };
    await expect(
      audited(ctxFor(coordinator), audit, target, async () => {
        throw err;
      }),
    ).rejects.toBe(err);
    expect(records).toEqual([
      expect.objectContaining({ action: "milestone.complete", outcome: "failure", resourceId: "t-1", details: { milestoneId: "m-1", status: "404" } }),
    ]);
  });
});
```

Run: `cd platform/gateway && NODE_OPTIONS=--experimental-vm-modules npx jest src/audit.test.ts`
Expected: FAIL — `createAudit` has the phase 1 signature and records nothing.

- [ ] **Step 4: Rewrite `src/audit.ts`**

```ts
import { randomUUID } from "node:crypto";
import type { Context } from "koa";
import { currentTraceId } from "@brokerflow/observability";
import type { User } from "./auth/users.js";
import { toErrorResponse } from "./errors.js";

export type AuditOutcome = "success" | "denied" | "failure";

/** One audit event as the gateway records it; the AuditQueue sends it to compliance-node (ADR-009). */
export interface AuditRecord {
  eventId: string;
  occurredAt: string;
  source: "gateway";
  actorId: string;
  role?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: AuditOutcome;
  details?: Record<string, string>;
  requestId?: string;
  correlationId?: string;
  traceId?: string;
}

export interface AuditInput {
  /** "<resource>.<verb>", e.g. "auth.login". */
  action: string;
  outcome: AuditOutcome;
  resourceType: string;
  resourceId?: string;
  /** Never passwords, tokens or party contact details. */
  details?: Record<string, string>;
  /** Defaults to the signed-in user; set it for events about someone not signed in. */
  actor?: string;
}

/**
 * Records an event only the gateway sees: sign-ins, refreshes, sign-outs, refused requests and failed
 * changes. Successful changes are recorded by the service that makes them, in the same transaction.
 */
export type Audit = (ctx: Context, input: AuditInput) => void;

export function createAudit(record: (event: AuditRecord) => void, now: () => number = Date.now): Audit {
  return (ctx, { action, outcome, resourceType, resourceId, details, actor }) => {
    const user = ctx.state.user as User | undefined;
    record({
      eventId: randomUUID(),
      occurredAt: new Date(now()).toISOString(),
      source: "gateway",
      actorId: actor ?? user?.id ?? "anonymous",
      role: user?.role,
      action,
      resourceType,
      resourceId,
      outcome,
      details,
      requestId: ctx.state.requestId as string | undefined,
      correlationId: ctx.state.correlationId as string | undefined,
      traceId: currentTraceId(),
    });
  };
}

/** Runs a change. If it fails, records the failure with the HTTP status it answered, then rethrows. */
export async function audited(
  ctx: Context,
  audit: Audit,
  target: Omit<AuditInput, "outcome" | "actor">,
  run: () => Promise<void>,
): Promise<void> {
  try {
    await run();
  } catch (err) {
    const { status } = toErrorResponse(err);
    audit(ctx, { ...target, outcome: "failure", details: { ...target.details, status: String(status) } });
    throw err;
  }
}
```

Run: `NODE_OPTIONS=--experimental-vm-modules npx jest src/audit.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Write the failing queue tests**

Create `platform/gateway/src/audit-queue.test.ts`:

```ts
import { describe, expect, it, jest } from "@jest/globals";
import { common, compliance } from "@brokerflow/contracts";
import { ThriftCallError, type Logger } from "@brokerflow/observability";
import type { AuditRecord } from "./audit.js";
import { AuditQueue, AuditRejected, complianceSender, type AuditQueueOptions } from "./audit-queue.js";
import type { ServiceClients } from "./clients.js";

// A local fake: test-helpers imports the whole app, which is rewired only in Step 7.
function fakeCompliance() {
  const recordAuditEvents = jest.fn<ServiceClients["compliance"]["recordAuditEvents"]>(async () => undefined);
  const clients = { compliance: { recordAuditEvents, listAuditEvents: jest.fn() } } as unknown as ServiceClients;
  return { clients, recordAuditEvents };
}

let n = 0;
const record = (over: Partial<AuditRecord> = {}): AuditRecord => ({
  eventId: `e-${++n}`,
  occurredAt: "2027-01-05T10:00:00.000Z",
  source: "gateway",
  actorId: "u-finance",
  role: "finance",
  action: "transaction.create",
  resourceType: "transaction",
  outcome: "denied",
  ...over,
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(send: AuditQueueOptions["send"], over: Partial<AuditQueueOptions> = {}) {
  const logger = { warn: jest.fn(), error: jest.fn() };
  const sleeps: number[] = [];
  let drops = 0;
  const queue = new AuditQueue({
    send,
    logger: logger as unknown as Logger,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 1,
    onDrop: () => void drops++,
    ...over,
  });
  return { queue, logger, sleeps, drops: () => drops };
}

describe("AuditQueue", () => {
  it("sends a burst in batches of at most 100", async () => {
    const sizes: number[] = [];
    const { queue } = setup(async (events) => void sizes.push(events.length));
    for (let i = 0; i < 250; i++) queue.push(record());
    await queue.idle();
    expect(sizes).toEqual([100, 100, 50]);
  });

  it("retries with growing pauses until compliance-node answers", async () => {
    const sent: AuditRecord[][] = [];
    let failures = 2;
    const { queue, sleeps, logger } = setup(async (events) => {
      if (failures-- > 0) throw new Error("ECONNREFUSED");
      sent.push(events);
    });
    queue.push(record());
    await queue.idle();
    expect(sleeps).toEqual([1000, 2000]);
    expect(sent).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it("caps the pause at 30 s, and jitters it down to half", async () => {
    let failures = 7;
    const capped = setup(async () => {
      if (failures-- > 0) throw new Error("ECONNREFUSED");
    });
    capped.queue.push(record());
    await capped.queue.idle();
    expect(capped.sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    let once = 1;
    const jittered = setup(
      async () => {
        if (once-- > 0) throw new Error("ECONNREFUSED");
      },
      { random: () => 0 },
    );
    jittered.queue.push(record());
    await jittered.queue.idle();
    expect(jittered.sleeps).toEqual([500]);
  });

  it("drops an event compliance-node rejects, logs it, and sends the rest", async () => {
    const sent: string[] = [];
    const { queue, logger, drops } = setup(async (events) => {
      if (events.some((e) => e.action === "Bad Action")) throw new AuditRejected("events[1].action: Must look like resource.verb");
      sent.push(...events.map((e) => e.eventId));
    });
    const [ok1, bad, ok2] = [record(), record({ action: "Bad Action" }), record()];
    for (const e of [ok1, bad, ok2]) queue.push(e);
    await queue.idle();
    expect(sent).toEqual([ok1.eventId, ok2.eventId]);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ audit_event: bad }), "audit event dropped");
    expect(drops()).toBe(1);
  });

  it("drops the oldest waiting event when the queue is full", async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const sent: string[] = [];
    const { queue, logger, drops } = setup(
      async (events) => {
        await blocked;
        sent.push(...events.map((e) => e.eventId));
      },
      { maxQueued: 2 },
    );
    const [e1, e2, e3, e4] = [record(), record(), record(), record()];
    queue.push(e1);
    await tick(); // e1 is now in flight
    queue.push(e2);
    queue.push(e3);
    queue.push(e4);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ audit_event: e2, reason: "audit queue full" }), "audit event dropped");
    release();
    await queue.idle();
    expect(sent).toEqual([e1.eventId, e3.eventId, e4.eventId]);
    expect(drops()).toBe(1);
  });

  it("sends what is waiting when it closes", async () => {
    const sent: string[] = [];
    const { queue, drops } = setup(async (events) => void sent.push(...events.map((e) => e.eventId)));
    queue.push(record());
    queue.push(record());
    await queue.close(5000);
    expect(sent).toHaveLength(2);
    expect(drops()).toBe(0);
  });

  it("logs what it could not send before the shutdown timeout", async () => {
    const { queue, logger, drops } = setup(
      async () => {
        throw new Error("ECONNREFUSED");
      },
      { sleep: () => new Promise(() => {}) },
    );
    const e = record();
    queue.push(e);
    await tick(); // the first attempt fails; the queue waits to retry
    await queue.close(20);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ audit_event: e, reason: "not sent before shutdown" }),
      "audit event dropped",
    );
    expect(drops()).toBe(1);
  });

  it("drops events pushed after it closed", async () => {
    const send = jest.fn<AuditQueueOptions["send"]>(async () => {});
    const { queue, logger } = setup(send);
    await queue.close();
    queue.push(record());
    expect(send).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ reason: "gateway shutting down" }), "audit event dropped");
  });
});

describe("complianceSender", () => {
  it("sends Thrift events as the gateway", async () => {
    const { clients, recordAuditEvents } = fakeCompliance();
    const e = record({ details: { status: "403" } });
    await complianceSender(clients)([e]);
    const [rc, events] = recordAuditEvents.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "gateway", role: "service" });
    expect(events[0]).toMatchObject({
      eventId: e.eventId,
      source: "gateway",
      outcome: compliance.AuditOutcome.DENIED,
      details: { status: "403" },
      resourceId: null,
    });
  });

  it("turns a ValidationError into AuditRejected", async () => {
    const { clients, recordAuditEvents } = fakeCompliance();
    recordAuditEvents.mockRejectedValueOnce(
      new common.ValidationError({
        message: "Audit request is invalid",
        fields: [new common.FieldError({ field: "events[0].action", message: "Must look like resource.verb" })],
      }),
    );
    const err = await complianceSender(clients)([record()]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuditRejected);
    expect((err as Error).message).toBe("Audit request is invalid; events[0].action: Must look like resource.verb");
  });

  it("passes other failures on, so the queue retries", async () => {
    const { clients, recordAuditEvents } = fakeCompliance();
    recordAuditEvents.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    await expect(complianceSender(clients)([record()])).rejects.toBeInstanceOf(ThriftCallError);
  });
});
```

Run: `NODE_OPTIONS=--experimental-vm-modules npx jest src/audit-queue.test.ts`
Expected: FAIL — `Cannot find module './audit-queue.js'`.

- [ ] **Step 6: Write the mapper, the compliance client and the queue**

Create `platform/gateway/src/mappers/audit.ts`:

```ts
import { compliance } from "@brokerflow/contracts";
import type { AuditOutcome, AuditRecord } from "../audit.js";

export const OUTCOME_TO_THRIFT: Record<AuditOutcome, number> = {
  success: compliance.AuditOutcome.SUCCESS,
  denied: compliance.AuditOutcome.DENIED,
  failure: compliance.AuditOutcome.FAILURE,
};

export function toThriftAuditEvent(record: AuditRecord): InstanceType<typeof compliance.AuditEvent> {
  return new compliance.AuditEvent({ ...record, outcome: OUTCOME_TO_THRIFT[record.outcome] });
}
```

In `src/clients.ts`, add to `ServiceClients` (after `transaction`):

```ts
  compliance: {
    recordAuditEvents(rc: RequestContext, events: InstanceType<typeof compliance.AuditEvent>[]): Promise<void>;
    listAuditEvents(
      rc: RequestContext,
      filter: InstanceType<typeof compliance.AuditFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof compliance.AuditPage>>;
  };
```

add `compliance` to the `@brokerflow/contracts` import, and in `createThriftClients`:

```ts
  type ComplianceClient = InstanceType<typeof ComplianceService.Client>;
  const complianceUrl = config.serviceUrls["compliance-node"];
  const onCompliance = <T>(rc: RequestContext, call: (c: ComplianceClient) => Promise<T>) =>
    callThrift(ComplianceService as ServiceModule<ComplianceClient>, complianceUrl, call, options(rc));
```

and in the returned object:

```ts
    compliance: {
      recordAuditEvents: (rc, events) => onCompliance(rc, (c) => c.recordAuditEvents(rc, events)),
      listAuditEvents: (rc, filter, page) => onCompliance(rc, (c) => c.listAuditEvents(rc, filter, page)),
    },
```

Create `platform/gateway/src/audit-queue.ts`:

```ts
import { randomUUID } from "node:crypto";
import { common } from "@brokerflow/contracts";
import type { Logger } from "@brokerflow/observability";
import type { AuditRecord } from "./audit.js";
import type { ServiceClients } from "./clients.js";
import { toThriftAuditEvent } from "./mappers/audit.js";

/** compliance-node refused the events as invalid: sending them again cannot succeed. */
export class AuditRejected extends Error {}

export interface AuditQueueOptions {
  /** Stores a batch; throws AuditRejected when compliance-node refuses it as invalid. */
  send: (events: AuditRecord[]) => Promise<void>;
  logger?: Logger;
  maxQueued?: number;
  batchSize?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Counts every dropped event (audit_queue_dropped_total). */
  onDrop?: () => void;
}

// An unref'd timer: a pending retry never keeps the process alive.
const sleepUnref = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/**
 * The gateway's own audit events on their way to compliance-node: bounded and in memory, retried with
 * the relay's pauses (1 s doubling to 30 s, with jitter). These are the only audit events that can be
 * lost (ADR-009); every loss is logged at error level with the event and counted.
 */
export class AuditQueue {
  private readonly waiting: AuditRecord[] = [];
  private pumping: Promise<void> | undefined;
  private closed = false;
  private readonly send: AuditQueueOptions["send"];
  private readonly logger?: Logger;
  private readonly maxQueued: number;
  private readonly batchSize: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly onDrop?: () => void;

  constructor(options: AuditQueueOptions) {
    this.send = options.send;
    this.logger = options.logger;
    this.maxQueued = options.maxQueued ?? 1000;
    this.batchSize = options.batchSize ?? 100;
    this.baseDelayMs = options.baseDelayMs ?? 1000;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.sleep = options.sleep ?? sleepUnref;
    this.random = options.random ?? Math.random;
    this.onDrop = options.onDrop;
  }

  push(event: AuditRecord): void {
    if (this.closed) {
      this.drop(event, "gateway shutting down");
      return;
    }
    this.waiting.push(event);
    this.trim();
    this.kick();
  }

  /** Resolves once nothing is waiting or in flight. */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  /** Sends what is waiting for up to timeoutMs, then logs anything left as lost. */
  async close(timeoutMs = 5000): Promise<void> {
    this.closed = true;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.idle(), new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
    clearTimeout(timer);
    for (const event of this.waiting.splice(0)) this.drop(event, "not sent before shutdown");
  }

  private kick(): void {
    if (this.pumping) return;
    this.pumping = this.pump().finally(() => {
      this.pumping = undefined;
      if (this.waiting.length > 0 && !this.closed) this.kick();
    });
  }

  private async pump(): Promise<void> {
    await Promise.resolve(); // let a burst of pushes fill the first batch
    let failures = 0;
    while (this.waiting.length > 0) {
      const batch = this.waiting.splice(0, this.batchSize);
      try {
        await this.sendIsolating(batch);
        failures = 0;
      } catch (err) {
        this.waiting.unshift(...batch);
        this.trim();
        if (this.closed) return; // close() logs what is left
        failures += 1;
        const delay = this.delay(failures);
        this.logger?.warn({ err, retry_in_ms: Math.round(delay), waiting: this.waiting.length }, "audit events not sent; retrying");
        await this.sleep(delay);
      }
    }
  }

  /**
   * Sends a batch. If compliance-node rejects it, sends its events one by one and drops the rejected
   * ones. Any other failure is thrown, and the whole batch is retried: events already stored are skipped
   * by their id, and a rejected one may be logged twice.
   */
  private async sendIsolating(batch: AuditRecord[]): Promise<void> {
    try {
      await this.send(batch);
      return;
    } catch (err) {
      if (!(err instanceof AuditRejected)) throw err;
    }
    for (const event of batch) {
      try {
        await this.send([event]);
      } catch (err) {
        if (!(err instanceof AuditRejected)) throw err;
        this.drop(event, `rejected by compliance-node: ${err.message}`);
      }
    }
  }

  private trim(): void {
    while (this.waiting.length > this.maxQueued) this.drop(this.waiting.shift()!, "audit queue full");
  }

  private drop(event: AuditRecord, reason: string): void {
    this.logger?.error({ audit_event: event, reason }, "audit event dropped");
    this.onDrop?.();
  }

  private delay(failures: number): number {
    const d = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (failures - 1));
    return d / 2 + this.random() * (d / 2);
  }
}

/** Sends to compliance-node's recordAuditEvents as the gateway; a ValidationError becomes AuditRejected. */
export function complianceSender(clients: ServiceClients): (events: AuditRecord[]) => Promise<void> {
  return async (events) => {
    const rc = new common.RequestContext({ requestId: randomUUID(), userId: "gateway", role: "service" });
    try {
      await clients.compliance.recordAuditEvents(rc, events.map(toThriftAuditEvent));
    } catch (err) {
      if (err instanceof common.ValidationError) {
        throw new AuditRejected([err.message, ...(err.fields ?? []).map((f) => `${f.field}: ${f.message}`)].join("; "));
      }
      throw err;
    }
  };
}
```

Run: `NODE_OPTIONS=--experimental-vm-modules npx jest src/audit-queue.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 7: Wire the gateway: actions, denials, the app, `main.ts` and the test helpers**

The gateway compiles again only once this whole step is done; Step 9 runs its tests.

`src/middleware/auth.ts` — change the koa import to `import type { Context, Middleware } from "koa";`, and replace `requirePermission` with:

```ts
/** What a refused request was about, for the audit trail. */
export type ResourceOf = (ctx: Context) => { resourceType: string; resourceId?: string };

/** Routes under /transactions: the transaction, when the path names one. */
export const transactionResource: ResourceOf = (ctx) => ({
  resourceType: "transaction",
  resourceId: (ctx.params as Record<string, string | undefined> | undefined)?.id,
});

/**
 * Requires the permission (permission matrix) and puts the role's scope for it on ctx.state.scope.
 * A refusal is recorded under the permission it lacked: "transaction:create" → "transaction.create".
 */
export function requirePermission(permission: Permission, audit: Audit, resourceOf?: ResourceOf): Middleware {
  return async (ctx, next) => {
    const user = ctx.state.user as User | undefined;
    const scope = user ? scopeFor(user.role, permission) : undefined;
    if (!scope) {
      const resource = resourceOf?.(ctx) ?? { resourceType: permission.split(":")[0]! };
      audit(ctx, { action: permission.replace(":", "."), outcome: "denied", ...resource });
      throw new ApiError(403, "forbidden", "Your role cannot perform this action");
    }
    ctx.state.scope = scope;
    await next();
  };
}
```

`src/routes/transactions.ts` — import `transactionResource` from `../middleware/auth.js`, then:

- `const canRead = requirePermission("transaction:read", audit, transactionResource);`
- the create route:

```ts
  router.post("/", requirePermission("transaction:create", audit, transactionResource), async (ctx) => {
    await audited(ctx, audit, { action: "transaction.create", resourceType: "transaction" }, async () => {
      const body = parseOr400(CreateTransactionRequest, ctx.request.body);
      if (ctx.state.scope === "own") assertCallerIsAgent(body, (ctx.state.user as User).email);
      const created = await clients.transaction.createTransaction(requestContext(ctx, true), toThriftCreate(body));
      ctx.status = 201;
      ctx.body = toTransactionDto(created);
    });
  });
```

- the complete route:

```ts
  router.post("/:id/milestones/:milestoneId/complete", requirePermission("milestone:complete", audit, transactionResource), async (ctx) => {
    const { id, milestoneId } = ctx.params as { id: string; milestoneId: string };
    const target = { action: "milestone.complete", resourceType: "transaction", resourceId: id, details: { milestoneId } };
    await audited(ctx, audit, target, async () => {
      const { evidence } = parseOr400(CompleteMilestoneRequest, ctx.request.body ?? {});
      const req = new transaction.CompleteMilestoneRequest({ transactionId: id, milestoneId, ...(evidence ? { evidence } : {}) } as never);
      ctx.body = toTransactionDto(await clients.transaction.completeMilestone(requestContext(ctx), req));
    });
  });
```

`src/routes/auth.ts` — the five `audit(...)` calls become:

```ts
      audit(ctx, { action: "auth.login", outcome: "failure", resourceType: "session", details: { username } });
```
```ts
    audit(ctx, { action: "auth.login", outcome: "success", resourceType: "session" });
```
```ts
        audit(ctx, { actor: err.userId, action: "auth.refresh", outcome: "failure", resourceType: "session" });
```
```ts
    audit(ctx, { action: "auth.refresh", outcome: "success", resourceType: "session" });
```
```ts
    if (userId) audit(ctx, { actor: userId, action: "auth.logout", outcome: "success", resourceType: "session" });
```

`src/app.ts` — import `type AuditRecord` from `./audit.js`; add to `AppDeps`:

```ts
  /** Where the gateway's own audit events go: the AuditQueue in the stack, an array in tests. */
  recordAudit: (event: AuditRecord) => void;
```

destructure `recordAudit` in `createApp`, and replace `const audit = createAudit(logger);` with `const audit = createAudit(recordAudit, now);`.

`src/main.ts` — becomes:

```ts
import { Redis } from "ioredis";
import { createCounter, createLogger, listen } from "@brokerflow/observability";
import { RedisRefreshStore } from "@brokerflow/security";
import { createApp } from "./app.js";
import { AuditQueue, complianceSender } from "./audit-queue.js";
import { createThriftClients } from "./clients.js";
import { loadConfig } from "./config.js";

const config = loadConfig();
const logger = createLogger("gateway", config.version);
const redis = config.redisUrl ? new Redis(config.redisUrl, { lazyConnect: false, maxRetriesPerRequest: 2 }) : undefined;
if (!redis) logger.warn("REDIS_URL is not set: refresh tokens are kept in memory (development only)");

const clients = createThriftClients(config);
const auditDrops = createCounter("audit_queue_dropped", "Audit events the gateway dropped: queue full, rejected, or unsent at shutdown.");
const auditQueue = new AuditQueue({ send: complianceSender(clients), logger, onDrop: () => auditDrops.add(1) });

const app = createApp({
  config,
  clients,
  logger,
  recordAudit: (event) => auditQueue.push(event),
  refreshStore: redis ? new RedisRefreshStore(redis) : undefined,
  ready: redis ? async () => void (await redis.ping()) : undefined,
});
listen(app, config.port, logger, async () => {
  await auditQueue.close(5000);
  await redis?.quit();
});
```

In `src/test-helpers.ts`, add `compliance` to the `@brokerflow/contracts` import, and:

```ts
export function sampleAuditEvent(over: Record<string, unknown> = {}): InstanceType<typeof compliance.AuditEvent> {
  return new compliance.AuditEvent({
    eventId: "e-1",
    occurredAt: "2027-01-05T09:30:00.000Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId: "t-1",
    outcome: compliance.AuditOutcome.SUCCESS,
    details: { milestoneId: "m-1", milestone: "Financing approval" },
    ...over,
  });
}
```

extend `FakeClients` with `compliance: jest.Mocked<ServiceClients["compliance"]>;`, and add to the object `fakeClients()` returns:

```ts
    compliance: {
      recordAuditEvents: jest.fn(async () => undefined),
      listAuditEvents: jest.fn(
        async () => new compliance.AuditPage({ items: [sampleAuditEvent()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
    },
```

Then, in `makeApp`, import `type AuditRecord` from `./audit.js`, replace the `auditLines` helper and pass `recordAudit`:

```ts
  const audits: AuditRecord[] = [];
  const app = createApp({ config, clients, logger, refreshStore, now, recordAudit: (event) => void audits.push(event) }).callback();
  return { app, clients, refreshStore, audits: () => audits };
```

(The logger and its `logLines` stay: error logs still go there.)

- [ ] **Step 8: Update the gateway tests for the new events**

`src/auth.test.ts` — rename `auditLines` to `audits` in each `makeApp()` destructuring, and change the expectations:

```ts
    expect(audits()).toEqual([
      expect.objectContaining({ actorId: "u-broker", role: "managing_broker", action: "auth.login", outcome: "success", resourceType: "session", source: "gateway" }),
    ]);
```
```ts
    expect(audits()).toEqual([
      expect.objectContaining({ actorId: "anonymous", action: "auth.login", outcome: "failure", details: { username: body.username } }),
    ]);
    // Never record what was typed as a password.
    expect(JSON.stringify(audits())).not.toContain(body.password);
```
```ts
    expect(audits()).toContainEqual(expect.objectContaining({ actorId: "u-coordinator", action: "auth.refresh", outcome: "failure" }));
```
```ts
    expect(audits()).toContainEqual(expect.objectContaining({ actorId: "u-finance", action: "auth.logout", outcome: "success" }));
```

`src/transactions.test.ts` — in "validates, maps to Thrift…", destructure `audits` and replace the audit expectation with:

```ts
    // A successful change is recorded by transaction-go, in the same database transaction.
    expect(audits()).toEqual([]);
```

in "a service failure on a mutation is audited as failure":

```ts
    expect(audits()).toEqual([
      expect.objectContaining({ action: "transaction.create", outcome: "failure", resourceType: "transaction", details: { status: "409" } }),
    ]);
```

rename "passes ids and trimmed evidence, and audits" to "passes ids and trimmed evidence", with `expect(audits()).toEqual([]);`, and add after it:

```ts
  test("a refused completion is recorded against its transaction", async () => {
    const { app, clients, audits } = makeApp();
    clients.transaction.completeMilestone.mockRejectedValueOnce(new common.Conflict({ message: "dependencies open" }));
    const res = await request(app).post("/api/v3/transactions/t-1/milestones/m-1/complete").set(await authFor("coordinator")).send({});
    expect(res.status).toBe(409);
    expect(audits()).toEqual([
      expect.objectContaining({
        action: "milestone.complete",
        outcome: "failure",
        resourceType: "transaction",
        resourceId: "t-1",
        details: { milestoneId: "m-1", status: "409" },
      }),
    ]);
  });
```

`src/permissions.test.ts` — replace "a 403 is audited as denied" with:

```ts
  test("a 403 is recorded as denied, under the permission it lacked", async () => {
    const { app, audits } = makeApp();
    await request(app).post("/api/v3/transactions").set(await authFor("finance")).send(createBodyFor("finance"));
    await request(app).post("/api/v3/transactions/t-1/milestones/m-1/complete").set(await authFor("finance")).send({});
    expect(audits()).toEqual([
      expect.objectContaining({ actorId: "u-finance", role: "finance", action: "transaction.create", outcome: "denied", resourceType: "transaction" }),
      expect.objectContaining({ actorId: "u-finance", action: "milestone.complete", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
    ]);
  });
```

Run: `grep -rn "auditLines\|transaction:create\"\|milestone:complete\"" platform/gateway/src --include=*.ts`
Expected: only `requirePermission("transaction:create", …)` and `requirePermission("milestone:complete", …)` (permission names), no `auditLines`.

- [ ] **Step 9: Run the gateway's checks**

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway`
Expected: PASS; overall ≥ 80%, `./src/auth/` ≥ 90%.

- [ ] **Step 10: Commit**

```bash
git add platform/observability/node/src/log.ts platform/observability/node/src/log.test.ts platform/observability/node/src/telemetry.ts platform/observability/node/src/telemetry.test.ts platform/observability/node/src/index.ts platform/gateway/src
git commit -m "feat(gateway): send sign-ins, denials and failed changes to compliance-node

The gateway's own audit events go through a bounded queue (1,000 events, 1 s to
30 s retries, 5 s flush at shutdown); every drop is logged and counted. Actions
use <resource>.<verb>, and successful changes are left to the services.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Gateway — Activity and Audit log endpoints, and `audit:read`

**Files:**
- Create: `contracts/api/src/audit.ts`, `contracts/api/src/audit.test.ts`, `platform/gateway/src/request-context.ts`, `platform/gateway/src/routes/audit.ts`, `platform/gateway/src/audit-routes.test.ts`
- Modify: `contracts/api/src/auth.ts`, `contracts/api/src/index.ts`, `platform/security/src/permissions.json`, `platform/gateway/src/auth/users.ts`, `platform/gateway/src/routes/transactions.ts`, `platform/gateway/src/mappers/audit.ts`, `platform/gateway/src/app.ts`, `platform/gateway/src/permissions.test.ts`, `platform/gateway/src/auth.test.ts`

**Interfaces:**
- Consumes: Task 7 (`ServiceClients.compliance`, `requirePermission`, `transactionResource`, `OUTCOME_TO_THRIFT`, `sampleAuditEvent`).
- Produces (`@brokerflow/api-contracts`): `AuditOutcome`, `AUDIT_ACTIONS`, `AuditEntry`, `AuditPage`, `ActivityQuery`, `AuditQuery`, `DEMO_DIRECTORY: readonly { username; name; role }[]`, `PERMISSIONS` including `"audit:read"`.
- Produces (REST): `GET /api/v3/transactions/:id/activity?page=&pageSize=` and `GET /api/v3/audit?actor=&action=&outcome=&from=&to=&page=&pageSize=`, both `{ items: AuditEntry[], page }`.

- [ ] **Step 1: Write the failing API contract tests**

Create `contracts/api/src/audit.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import { ActivityQuery, AuditEntry, AuditQuery } from "./audit.js";

describe("AuditQuery", () => {
  it("defaults the page and coerces query strings", () => {
    expect(AuditQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(AuditQuery.parse({ actor: "u-finance", outcome: "denied", from: "2027-01-04", to: "2027-01-05", page: "2", pageSize: "50" })).toEqual({
      actor: "u-finance",
      outcome: "denied",
      from: "2027-01-04",
      to: "2027-01-05",
      page: 2,
      pageSize: 50,
    });
  });

  it.each([
    ["a page size over 100", { pageSize: "101" }, "pageSize"],
    ["an unknown outcome", { outcome: "maybe" }, "outcome"],
    ["a date that does not exist", { from: "2027-02-30" }, "from"],
    ["a date in another format", { to: "05/01/2027" }, "to"],
    ["to before from", { from: "2027-01-05", to: "2027-01-04" }, "to"],
  ])("rejects %s", (_name, query, field) => {
    const result = AuditQuery.safeParse(query);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });
});

describe("ActivityQuery", () => {
  it("pages 20 at a time by default", () => {
    expect(ActivityQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
  });
});

describe("AuditEntry", () => {
  it("accepts an entry without the optional fields", () => {
    const entry = {
      eventId: "e-1",
      occurredAt: "2027-01-05T10:00:00.000Z",
      source: "gateway",
      actorId: "anonymous",
      actorName: "anonymous",
      action: "auth.login",
      resourceType: "session",
      outcome: "failure",
      details: { username: "nobody" },
    };
    expect(AuditEntry.parse(entry)).toEqual(entry);
  });
});
```

Run: `npm test -w @brokerflow/api-contracts`
Expected: FAIL — `Cannot find module './audit.js'`.

- [ ] **Step 2: Write the schemas, the permission and the demo directory**

Create `contracts/api/src/audit.ts`:

```ts
import { z } from "zod";
import { PageInfo } from "./transactions.js";

// The audit trail (ADR-009), as the gateway serves it from compliance-node.

export const AuditOutcome = z.enum(["success", "denied", "failure"]);
export type AuditOutcome = z.infer<typeof AuditOutcome>;

/** The actions recorded today. A refused request is recorded under the permission it lacked, e.g. "audit.read". */
export const AUDIT_ACTIONS = [
  "transaction.create",
  "milestone.complete",
  "auth.login",
  "auth.refresh",
  "auth.logout",
  "transaction.read",
  "audit.read",
  "system.health",
] as const;

export const AuditEntry = z.object({
  eventId: z.string(),
  occurredAt: z.string(),
  source: z.string(),
  actorId: z.string(),
  /** The user's name from the gateway's directory, or actorId when it does not know them. */
  actorName: z.string(),
  role: z.string().optional(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string().optional(),
  outcome: AuditOutcome,
  details: z.record(z.string(), z.string()),
  requestId: z.string().optional(),
  correlationId: z.string().optional(),
  traceId: z.string().optional(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export const AuditPage = z.object({ items: z.array(AuditEntry), page: PageInfo });
export type AuditPage = z.infer<typeof AuditPage>;

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

export const ActivityQuery = z.object(paging);
export type ActivityQuery = z.infer<typeof ActivityQuery>;

/** A calendar day, YYYY-MM-DD, read in UTC. */
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "Not a real date");

/** from starts at 00:00 UTC; to includes its whole day. */
export const AuditQuery = z
  .object({
    actor: z.string().max(100).optional(),
    action: z.string().max(100).optional(),
    outcome: AuditOutcome.optional(),
    from: Day.optional(),
    to: Day.optional(),
    ...paging,
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ["to"], message: "Must be on or after the from date" });
export type AuditQuery = z.infer<typeof AuditQuery>;
```

In `contracts/api/src/index.ts`, add `export * from "./audit.js";`.

In `contracts/api/src/auth.ts`, change `PERMISSIONS` and add the directory after `Role`:

```ts
export const PERMISSIONS = ["transaction:read", "transaction:create", "milestone:complete", "system:health", "audit:read"] as const;
```

```ts
/** The demo users, one per role; ids are "u-<username>". The gateway signs them in; the Audit log filters by them. */
export const DEMO_DIRECTORY: readonly { username: string; name: string; role: Role }[] = [
  { username: "coordinator", name: "Casey Coordinator", role: "coordinator" },
  { username: "compliance", name: "Morgan Compliance", role: "compliance" },
  { username: "finance", name: "Avery Finance", role: "finance" },
  { username: "office", name: "Jordan Office", role: "office_manager" },
  { username: "broker", name: "Taylor Broker", role: "managing_broker" },
  { username: "agent", name: "Riley Agent", role: "agent" },
  { username: "admin", name: "Quinn Admin", role: "admin" },
];
```

In `platform/security/src/permissions.json`, add the entry:

```json
  "audit:read": { "compliance": "all", "managing_broker": "all", "admin": "all" }
```

In `platform/gateway/src/auth/users.ts`, import `DEMO_DIRECTORY` from `@brokerflow/api-contracts` and build the users from it:

```ts
/** One demo user per role. They share DEMO_USER_PASSWORD (development and demos only). */
export const DEMO_USERS: readonly User[] = DEMO_DIRECTORY.map((u) => user(u.username, u.name, u.role));
```

Run: `npm test -w @brokerflow/api-contracts -w @brokerflow/security && npm run build -w @brokerflow/api-contracts -w @brokerflow/security`
Expected: PASS (the auth test that keeps `PERMISSIONS` and `permissions.json` in step passes with both updated).

- [ ] **Step 3: Write the failing gateway route tests**

Create `platform/gateway/src/audit-routes.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { common, compliance } from "@brokerflow/contracts";
import { ThriftCallError } from "@brokerflow/observability";
import { authFor, makeApp, sampleAuditEvent } from "./test-helpers.js";

describe("GET /transactions/:id/activity", () => {
  test("loads the transaction in the caller's scope, then its events, with names", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get("/api/v3/transactions/t-1/activity?page=2&pageSize=5").set(await authFor("agent"));
    expect(res.status).toBe(200);
    const [rc, id] = clients.transaction.getTransaction.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "u-agent", scope: "own" });
    expect(id).toBe("t-1");
    const [, filter, page] = clients.compliance.listAuditEvents.mock.calls[0]!;
    expect(filter).toMatchObject({ resourceType: "transaction", resourceId: "t-1" });
    expect(page).toMatchObject({ page: 2, pageSize: 5 });
    expect(res.body).toEqual({
      items: [
        {
          eventId: "e-1",
          occurredAt: "2027-01-05T09:30:00.000Z",
          source: "transaction-go",
          actorId: "u-coordinator",
          actorName: "Casey Coordinator",
          role: "coordinator",
          action: "milestone.complete",
          resourceType: "transaction",
          resourceId: "t-1",
          outcome: "success",
          details: { milestoneId: "m-1", milestone: "Financing approval" },
        },
      ],
      page: { page: 1, pageSize: 20, total: 1 },
    });
  });

  test("answers 404 outside the caller's scope, without reading the trail", async () => {
    const { app, clients } = makeApp();
    clients.transaction.getTransaction.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-2 not found" }));
    const res = await request(app).get("/api/v3/transactions/t-2/activity").set(await authFor("agent"));
    expect(res.status).toBe(404);
    expect(clients.compliance.listAuditEvents).not.toHaveBeenCalled();
  });

  test("answers 503 while compliance-node is down", async () => {
    const { app, clients } = makeApp();
    clients.compliance.listAuditEvents.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    const res = await request(app).get("/api/v3/transactions/t-1/activity").set(await authFor("coordinator"));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("service_unavailable");
  });
});

describe("GET /audit", () => {
  test("needs audit:read", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/v3/audit").set(await authFor("coordinator"))).status).toBe(403);
    expect((await request(app).get("/api/v3/audit").set(await authFor("compliance"))).status).toBe(200);
  });

  test("passes the filters on, with the to date covering its whole day", async () => {
    const { app, clients } = makeApp();
    const res = await request(app)
      .get("/api/v3/audit?actor=u-finance&action=auth.login&outcome=denied&from=2027-01-04&to=2027-01-05&page=1&pageSize=50")
      .set(await authFor("compliance"));
    expect(res.status).toBe(200);
    const [, filter, page] = clients.compliance.listAuditEvents.mock.calls[0]!;
    expect(filter).toMatchObject({
      actorId: "u-finance",
      action: "auth.login",
      outcome: compliance.AuditOutcome.DENIED,
      from: "2027-01-04T00:00:00.000Z",
      to: "2027-01-06T00:00:00.000Z",
    });
    expect(page).toMatchObject({ page: 1, pageSize: 50 });
  });

  test.each([["from=2027-02-30"], ["pageSize=101"], ["from=2027-01-05&to=2027-01-04"]])("rejects ?%s with 400", async (query) => {
    const { app, clients } = makeApp();
    const res = await request(app).get(`/api/v3/audit?${query}`).set(await authFor("compliance"));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("validation_failed");
    expect(clients.compliance.listAuditEvents).not.toHaveBeenCalled();
  });

  test("falls back to the id for actors the directory does not know", async () => {
    const { app, clients } = makeApp();
    clients.compliance.listAuditEvents.mockResolvedValueOnce(
      new compliance.AuditPage({ items: [sampleAuditEvent({ actorId: "u-ghost" })], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
    );
    const res = await request(app).get("/api/v3/audit").set(await authFor("admin"));
    expect(res.body.items[0].actorName).toBe("u-ghost");
  });
});
```

In `src/permissions.test.ts`, add to `ROUTES`:

```ts
  { method: "get", path: "/api/v3/transactions/t-1/activity", permission: "transaction:read" },
  { method: "get", path: "/api/v3/audit", permission: "audit:read" },
```

In `src/auth.test.ts`, the managing broker's permissions now include the audit log:

```ts
    expect(body.user.permissions).toEqual({ "transaction:read": "all", "system:health": "all", "audit:read": "all" });
```

Run: `cd platform/gateway && NODE_OPTIONS=--experimental-vm-modules npx jest src/audit-routes.test.ts src/permissions.test.ts`
Expected: FAIL — the routes answer 404 `Route not found`.

- [ ] **Step 4: Write the routes**

Create `platform/gateway/src/request-context.ts` by moving `requestContext` out of `routes/transactions.ts` (unchanged body, now exported):

```ts
import type { Context } from "koa";
import { common } from "@brokerflow/contracts";
import type { User } from "./auth/users.js";
import { ApiError } from "./errors.js";

/** RequestContext for Thrift calls: who is calling, at what scope, under which correlation id. */
export function requestContext(ctx: Context, useIdempotencyKey = false) {
  const user = ctx.state.user as User;
  let requestId = ctx.state.requestId as string;
  const key = ctx.get("Idempotency-Key");
  if (useIdempotencyKey && key) {
    if (key.length > 100) throw new ApiError(400, "validation_failed", "Idempotency-Key is too long");
    requestId = key;
  }
  return new common.RequestContext({
    requestId,
    userId: user.id,
    role: user.role,
    email: user.email,
    scope: (ctx.state.scope as string | undefined) ?? "all",
    correlationId: ctx.state.correlationId as string,
  });
}
```

In `routes/transactions.ts`, delete the local `requestContext` and import it from `../request-context.js` (drop imports that become unused).

Append to `src/mappers/audit.ts`:

```ts
import type { AuditEntry, AuditPage, AuditQuery } from "@brokerflow/api-contracts";
import type { UserDirectory } from "../auth/users.js";

const OUTCOME_FROM_THRIFT: Partial<Record<number, AuditOutcome>> = {
  [compliance.AuditOutcome.SUCCESS]: "success",
  [compliance.AuditOutcome.DENIED]: "denied",
  [compliance.AuditOutcome.FAILURE]: "failure",
};
const DAY_MS = 86_400_000;
const optional = (value: string | null | undefined) => value ?? undefined;

/** from/to are UTC days: from starts at its midnight; to includes its whole day, so it ends at the next midnight. */
export function toThriftAuditFilter(query: AuditQuery): InstanceType<typeof compliance.AuditFilter> {
  return new compliance.AuditFilter({
    actorId: query.actor || undefined,
    action: query.action || undefined,
    outcome: query.outcome ? OUTCOME_TO_THRIFT[query.outcome] : undefined,
    from: query.from ? new Date(`${query.from}T00:00:00Z`).toISOString() : undefined,
    to: query.to ? new Date(Date.parse(`${query.to}T00:00:00Z`) + DAY_MS).toISOString() : undefined,
  });
}

export function toAuditEntryDto(event: InstanceType<typeof compliance.AuditEvent>, users: UserDirectory): AuditEntry {
  return {
    eventId: event.eventId,
    occurredAt: event.occurredAt,
    source: event.source,
    actorId: event.actorId,
    actorName: users.byId(event.actorId)?.name ?? event.actorId,
    role: optional(event.role),
    action: event.action,
    resourceType: event.resourceType,
    resourceId: optional(event.resourceId),
    outcome: OUTCOME_FROM_THRIFT[event.outcome] ?? "failure",
    details: event.details ?? {},
    requestId: optional(event.requestId),
    correlationId: optional(event.correlationId),
    traceId: optional(event.traceId),
  };
}

export function toAuditPageDto(page: InstanceType<typeof compliance.AuditPage>, users: UserDirectory): AuditPage {
  return {
    items: page.items.map((event) => toAuditEntryDto(event, users)),
    page: { page: page.page.page, pageSize: page.page.pageSize, total: page.page.total },
  };
}
```

(Move these `import` lines to the top of the file with the existing one, and import `type AuditOutcome` from `../audit.js` alongside `AuditRecord`.)

Create `platform/gateway/src/routes/audit.ts`:

```ts
import Router from "@koa/router";
import { ActivityQuery, AuditQuery } from "@brokerflow/api-contracts";
import { common, compliance } from "@brokerflow/contracts";
import type { Audit } from "../audit.js";
import type { UserDirectory } from "../auth/users.js";
import type { ServiceClients } from "../clients.js";
import { parseOr400 } from "../errors.js";
import { toAuditPageDto, toThriftAuditFilter } from "../mappers/audit.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

const pageOf = ({ page, pageSize }: { page: number; pageSize: number }) => new common.PageRequest({ page, pageSize });

/** The audit trail (ADR-009): a transaction's Activity, and the global Audit log. */
export function auditRoutes(clients: ServiceClients, users: UserDirectory, audit: Audit): Router {
  const router = new Router();

  router.get("/transactions/:id/activity", requirePermission("transaction:read", audit, transactionResource), async (ctx) => {
    const id = ctx.params.id!;
    const query = parseOr400(ActivityQuery, ctx.query, "Query is invalid");
    const rc = requestContext(ctx);
    // Loading the transaction first applies the caller's scope: outside it, this answers 404.
    await clients.transaction.getTransaction(rc, id);
    const filter = new compliance.AuditFilter({ resourceType: "transaction", resourceId: id });
    ctx.body = toAuditPageDto(await clients.compliance.listAuditEvents(rc, filter, pageOf(query)), users);
  });

  router.get("/audit", requirePermission("audit:read", audit), async (ctx) => {
    const query = parseOr400(AuditQuery, ctx.query, "Query is invalid");
    const page = await clients.compliance.listAuditEvents(requestContext(ctx), toThriftAuditFilter(query), pageOf(query));
    ctx.body = toAuditPageDto(page, users);
  });

  return router;
}
```

In `src/app.ts`, import `auditRoutes` and register it with the other API routers:

```ts
  for (const router of [meRoutes(), transactionRoutes(clients, audit), auditRoutes(clients, users, audit), systemRoutes(clients, config.version, audit)]) {
```

- [ ] **Step 5: Run the gateway's checks**

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway`
Expected: PASS, including 14 new permission-matrix cases (7 roles × 2 routes) and the 9 route tests.

- [ ] **Step 6: Commit**

```bash
git add contracts/api/src/audit.ts contracts/api/src/audit.test.ts contracts/api/src/auth.ts contracts/api/src/index.ts platform/security/src/permissions.json platform/gateway/src
git commit -m "feat(gateway): serve a transaction's activity and the audit log

GET /transactions/:id/activity reads the trail of a transaction the caller can
read (404 outside their scope); GET /audit filters the whole trail for holders of
the new audit:read permission (compliance, managing broker, admin).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: web-hydra — the Activity section

**Files:**
- Create: `apps/web-hydra/src/audit-format.tsx`, `src/components/ActivitySection.tsx`, `src/components/ActivitySection.test.tsx`
- Modify: `src/api.ts`, `src/format.ts`, `src/components/icons.tsx`, `src/pages/TransactionPage.tsx`, `src/pages/TransactionPage.test.tsx`, `src/test-utils.tsx`

**Interfaces:**
- Consumes: Task 8 (`AuditEntry`, `AuditPage`, `AuditOutcome`, `GET /bff/api/transactions/:id/activity` through the BFF pass-through).
- Produces: `api.transactionActivity(id, page?, pageSize?)`, `api.auditLog(query: AuditLogQuery)`, `interface AuditLogQuery`; `formatDateTime(iso)`; icons `CheckIcon`, `BlockIcon`, `AlertIcon` (take `size`), `AuditIcon`; `OutcomeBadge`, `EventTime`, `ActivitySentence`, `actionLabel` from `src/audit-format.tsx`; `ActivitySection({ transactionId, reloadKey })`; `ACTIVITY_RELOAD_MS = 2000`; test helpers `auditEntry()`, `compliance` (person), `PERMISSIONS.compliance`.

- [ ] **Step 1: Add the API calls, the time format, the icons and the test helpers**

`src/api.ts` — add `AuditEntry`, `AuditOutcome` and `AuditPage` to both the `import type` list and the `export type` list, then:

```ts
export interface AuditLogQuery {
  actor?: string;
  action?: string;
  outcome?: string;
  from?: string;
  to?: string;
  page?: number;
}
```

and in `api`:

```ts
  transactionActivity: (id: string, page = 1, pageSize = 20) =>
    request<AuditPage>(`/bff/api/transactions/${encodeURIComponent(id)}/activity?page=${page}&pageSize=${pageSize}`),
  auditLog: (query: AuditLogQuery) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== "") params.set(key, String(value));
    return request<AuditPage>(`/bff/api/audit?${params}`);
  },
```

`src/format.ts` — add:

```ts
const DATE_TIME = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Dec 13, 17:17", in the viewer's time zone. */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME.format(date);
}
```

`src/components/icons.tsx` — give `Icon` a size (`function Icon({ children, size = 20 }: { children: ReactNode; size?: number })`, with `width={size} height={size}`), and add:

```tsx
type SizedIcon = { size?: number };

export const CheckIcon = ({ size }: SizedIcon) => (
  <Icon size={size}>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
);

export const BlockIcon = ({ size }: SizedIcon) => (
  <Icon size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="m5.7 5.7 12.6 12.6" />
  </Icon>
);

export const AlertIcon = ({ size }: SizedIcon) => (
  <Icon size={size}>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    <path d="M12 9v4M12 17h.01" />
  </Icon>
);

export const AuditIcon = () => (
  <Icon>
    <path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6z" />
    <path d="m9 12 2 2 4-4" />
  </Icon>
);
```

`src/test-utils.tsx` — add `compliance: { "transaction:read": "all", "audit:read": "all" }` to `PERMISSIONS`, add `"audit:read": "all"` to `admin`'s entry, and add:

```ts
export const compliance = person("compliance", "Morgan Compliance", "compliance");

export function auditEntry(over: Partial<AuditEntry> = {}): AuditEntry {
  return {
    eventId: "e-1",
    occurredAt: "2026-12-13T12:00:00.000Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    actorName: "Casey Coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId: "d-1",
    outcome: "success",
    details: { milestoneId: "m-1", milestone: "Home inspection" },
    ...over,
  };
}
```

(import `type AuditEntry` from `./api`). Noon UTC keeps the date "Dec 13" in every time zone from UTC−11 to UTC+11.

- [ ] **Step 2: Write the failing Activity tests**

Create `src/components/ActivitySection.test.tsx`:

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
import { auditEntry, mockFetch, renderAt } from "../test-utils";
import { ActivitySection } from "./ActivitySection";

const ACTIVITY = "GET /bff/api/transactions/d-1/activity";
const page = (items: AuditEntry[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

describe("ActivitySection", () => {
  it("reads each event as a sentence, newest first", async () => {
    mockFetch({
      [ACTIVITY]: page([
        auditEntry({ eventId: "e-2", details: { milestone: "Home inspection", evidence: "Report received" } }),
        auditEntry({ eventId: "e-1", action: "transaction.create", details: { address: "12 Harbour St", office: "Downtown" } }),
      ]),
    });
    renderAt(<ActivitySection transactionId="d-1" />);
    const rows = within(await screen.findByRole("list", { name: "Activity" })).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Casey Coordinator completed Home inspection · Evidence: Report received");
    expect(rows[1]).toHaveTextContent("Casey Coordinator opened this transaction");
    const time = within(rows[0]!).getByText(/Dec 13/);
    expect(time).toHaveAttribute("dateTime", "2026-12-13T12:00:00.000Z");
    expect(time).toHaveAttribute("title");
  });

  it("shows refused and failed events with their outcome in words", async () => {
    mockFetch({ [ACTIVITY]: page([auditEntry({ actorName: "Riley Agent", outcome: "denied", details: { milestone: "Appraisal" } })]) });
    renderAt(<ActivitySection transactionId="d-1" />);
    const row = (await screen.findAllByRole("listitem"))[0]!;
    expect(row).toHaveTextContent("Riley Agent tried to complete Appraisal");
    expect(within(row).getByText("Denied")).toBeInTheDocument();
  });

  it("loads 20 at a time with Show more", async () => {
    const first = Array.from({ length: 20 }, (_, i) => auditEntry({ eventId: `e-${i}` }));
    const fetch = mockFetch({
      [ACTIVITY]: ({ url }) => (url.includes("page=2") ? page([auditEntry({ eventId: "e-20" })], 21, 2) : page(first, 21)),
    });
    renderAt(<ActivitySection transactionId="d-1" />);
    await screen.findByRole("list", { name: "Activity" });
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(21));
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
    expect(String(fetch.mock.calls.at(-1)![0])).toContain("page=2&pageSize=20");
  });

  it("offers Retry while compliance-node is unavailable", async () => {
    let down = true;
    mockFetch({
      [ACTIVITY]: () =>
        down ? { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } : page([auditEntry()]),
    });
    renderAt(<ActivitySection transactionId="d-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Activity isn't available right now.");
    down = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("list", { name: "Activity" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when there is no activity yet, and refreshes on request", async () => {
    const fetch = mockFetch({ [ACTIVITY]: page([]) });
    renderAt(<ActivitySection transactionId="d-1" />);
    expect(await screen.findByText("No activity yet.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  });
});
```

Run: `npx vitest run src/components/ActivitySection.test.tsx` (in `apps/web-hydra`)
Expected: FAIL — `Failed to resolve import "./ActivitySection"`.

- [ ] **Step 3: Write the format helpers and the section**

Create `src/audit-format.tsx`:

```tsx
import type { ReactNode } from "react";
import type { AuditEntry, AuditOutcome } from "./api";
import { AlertIcon, BlockIcon, CheckIcon } from "./components/icons";
import { Chip } from "./components/ui";
import { formatDateTime } from "./format";

const OUTCOMES: Record<AuditOutcome, { label: string; kind: string; icon: ReactNode }> = {
  success: { label: "Success", kind: "ok", icon: <CheckIcon size={14} /> },
  denied: { label: "Denied", kind: "degraded", icon: <BlockIcon size={14} /> },
  failure: { label: "Failure", kind: "down", icon: <AlertIcon size={14} /> },
};

/** The outcome as an icon and a word, never colour alone. */
export function OutcomeBadge({ outcome }: { outcome: AuditOutcome }) {
  const { label, kind, icon } = OUTCOMES[outcome];
  return (
    <Chip kind={kind}>
      <span className="inline-flex items-center gap-1">
        {icon}
        {label}
      </span>
    </Chip>
  );
}

/** Short local time; the full timestamp on hover. */
export function EventTime({ value, className }: { value: string; className?: string }) {
  return (
    <time dateTime={value} title={new Date(value).toLocaleString()} className={className}>
      {formatDateTime(value)}
    </time>
  );
}

const ACTIONS: Record<string, { label: string; done: string; attempt: string }> = {
  "transaction.create": { label: "Transaction opened", done: "opened", attempt: "tried to open" },
  "milestone.complete": { label: "Milestone completed", done: "completed", attempt: "tried to complete" },
  "transaction.read": { label: "Transaction viewed", done: "viewed", attempt: "tried to view" },
  "auth.login": { label: "Signed in", done: "signed in", attempt: "tried to sign in" },
  "auth.refresh": { label: "Session refreshed", done: "refreshed the session", attempt: "tried to refresh the session" },
  "auth.logout": { label: "Signed out", done: "signed out", attempt: "tried to sign out" },
  "audit.read": { label: "Audit log opened", done: "opened the audit log", attempt: "tried to open the audit log" },
  "system.health": { label: "System status viewed", done: "viewed system status", attempt: "tried to view system status" },
};

/** "Milestone completed"; an action this screen does not know shows as it is. */
export function actionLabel(action: string): string {
  return ACTIONS[action]?.label ?? action;
}

/** One Activity row: "Casey Coordinator completed Home inspection · Evidence: …". */
export function ActivitySentence({ entry }: { entry: AuditEntry }) {
  const phrase = ACTIONS[entry.action];
  const verb = phrase ? (entry.outcome === "success" ? phrase.done : phrase.attempt) : entry.action;
  let object: ReactNode = null;
  if (entry.action === "milestone.complete") object = <strong className="font-semibold">{entry.details.milestone ?? "a milestone"}</strong>;
  else if (entry.action.startsWith("transaction.")) object = "this transaction";
  return (
    <span>
      <strong className="font-semibold">{entry.actorName}</strong> {verb}
      {object && <> {object}</>}
      {entry.details.evidence && <span className="text-muted"> · Evidence: {entry.details.evidence}</span>}
    </span>
  );
}
```

Create `src/components/ActivitySection.tsx`:

```tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AuditEntry } from "../api";
import { ActivitySentence, EventTime, OutcomeBadge } from "../audit-format";
import { Button, Card, noticeClass } from "./ui";

const PAGE_SIZE = 20;

/** A transaction's audit trail, newest first (ADR-009). A new reloadKey reloads the first page. */
export function ActivitySection({ transactionId, reloadKey = 0 }: { transactionId: string; reloadKey?: number }) {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const latest = useRef(0);

  const load = useCallback(
    async (nextPage: number) => {
      const call = ++latest.current;
      setStatus("loading");
      try {
        const result = await api.transactionActivity(transactionId, nextPage, PAGE_SIZE);
        if (call !== latest.current) return;
        setItems((current) => (nextPage === 1 ? result.items : [...current, ...result.items]));
        setTotal(result.page.total);
        setPage(nextPage);
        setStatus("ready");
      } catch {
        if (call === latest.current) setStatus("error");
      }
    },
    [transactionId],
  );

  useEffect(() => {
    void load(1);
  }, [load, reloadKey]);

  return (
    <section aria-labelledby="activity-heading">
      <Card>
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="activity-heading" className="text-lg font-semibold">
            Activity
          </h2>
          <Button size="sm" onClick={() => void load(1)} disabled={status === "loading"}>
            Refresh
          </Button>
        </div>
        {status === "error" && (
          <div role="alert" className={`${noticeClass("danger")} mb-3 flex flex-wrap items-center justify-between gap-3`}>
            <span>Activity isn't available right now.</span>
            <Button size="sm" onClick={() => void load(1)}>
              Retry
            </Button>
          </div>
        )}
        {status === "loading" && items.length === 0 && <p className="text-sm text-muted">Loading activity…</p>}
        {status === "ready" && items.length === 0 && <p className="text-sm text-muted">No activity yet.</p>}
        {items.length > 0 && (
          <ol aria-label="Activity" className="divide-y divide-line">
            {items.map((entry) => (
              <li key={entry.eventId} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0">
                <ActivitySentence entry={entry} />
                {entry.outcome !== "success" && <OutcomeBadge outcome={entry.outcome} />}
                <span aria-hidden="true" className="text-muted">
                  ·
                </span>
                <EventTime value={entry.occurredAt} className="text-xs text-muted" />
              </li>
            ))}
          </ol>
        )}
        {items.length < total && status !== "error" && (
          <Button size="sm" className="mt-3" onClick={() => void load(page + 1)} disabled={status === "loading"}>
            Show more
          </Button>
        )}
      </Card>
    </section>
  );
}
```

Run: `npx vitest run src/components/ActivitySection.test.tsx`
Expected: PASS, 5 tests.

- [ ] **Step 4: Write the failing transaction page test**

In `src/pages/TransactionPage.test.tsx`, add `vi` to the vitest import and `ACTIVITY_RELOAD_MS` to the page import, and define next to `view`:

```ts
const noActivity = { "GET /bff/api/transactions/d-1/activity": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } };
```

Spread `...noActivity` into every existing `mockFetch({...})` call that serves `GET /bff/views/transaction/d-1` with a 200. In "marks a milestone done…", the POST is no longer the second fetch; replace the last line with:

```ts
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({});
```

and add:

```tsx
  it("shows Activity below the milestones and reloads it 2 s after the user's change", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fetch = mockFetch({
        "GET /bff/views/transaction/d-1": { body: view },
        ...noActivity,
        "POST /bff/api/transactions/d-1/milestones/m-inspection/complete": { body: sampleTransaction() },
      });
      renderPage();
      expect(await screen.findByRole("heading", { name: "Activity" })).toBeInTheDocument();
      const activityCalls = () => fetch.mock.calls.filter(([url]) => String(url).includes("/activity")).length;
      expect(activityCalls()).toBe(1);

      const row = (await screen.findByRole("heading", { name: "Home inspection" })).closest("li")!;
      await userEvent.click(within(row).getByRole("button", { name: /mark done/i }));
      await screen.findByText("Home inspection marked done");
      expect(activityCalls()).toBe(1);
      await vi.advanceTimersByTimeAsync(ACTIVITY_RELOAD_MS);
      expect(activityCalls()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
```

Run: `npx vitest run src/pages/TransactionPage.test.tsx`
Expected: FAIL — `ACTIVITY_RELOAD_MS` is not exported; no "Activity" heading.

- [ ] **Step 5: Put the section on the transaction page**

In `src/pages/TransactionPage.tsx`: import `useRef` from react and `ActivitySection` from `../components/ActivitySection`; add above the component:

```ts
/** The relay delivers within about a second (ADR-009): Activity reloads once, this long after the user's own change. */
export const ACTIVITY_RELOAD_MS = 2000;
```

add with the other hooks, before the first early `return`:

```ts
  const [activityKey, setActivityKey] = useState(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(reloadTimer.current), []);
```

in `complete`, after `setNotice(...)`:

```ts
      clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(() => setActivityKey((key) => key + 1), ACTIVITY_RELOAD_MS);
```

and after the milestones/parties grid `</div>`, before the closing `</>`:

```tsx
      <div className="mt-5">
        <ActivitySection transactionId={transaction.id} reloadKey={activityKey} />
      </div>
```

- [ ] **Step 6: Run the app's checks**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS; coverage ≥ 80%.

- [ ] **Step 7: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): show a transaction's activity

Newest first, 20 at a time, each event as a sentence with its local time; refused
and failed events carry their outcome in words. The section reloads 2 s after the
user's own change and offers Retry while compliance-node is down.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: web-hydra — the Audit log page

**Files:**
- Create: `apps/web-hydra/src/pages/AuditLogPage.tsx`, `src/pages/AuditLogPage.test.tsx`
- Modify: `src/App.tsx`, `src/App.test.tsx`, `src/components/Layout.tsx`, `src/components/Layout.test.tsx`

**Interfaces:**
- Consumes: Task 8 (`AUDIT_ACTIONS`, `DEMO_DIRECTORY`, `GET /bff/api/audit`), Task 9 (`api.auditLog`, `OutcomeBadge`, `EventTime`, `actionLabel`, `AuditIcon`, test helpers).
- Produces: route `/audit` behind `audit:read`; sidebar link "Audit log".

- [ ] **Step 1: Write the failing page tests**

Create `src/pages/AuditLogPage.test.tsx`:

```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
import { auditEntry, compliance, mockFetch, renderAt, signIn } from "../test-utils";
import { AuditLogPage } from "./AuditLogPage";

function Location() {
  return <output aria-label="Location">{useLocation().search}</output>;
}

function renderPage(path = "/audit") {
  signIn(compliance);
  return renderAt(
    <Routes>
      <Route
        path="/audit"
        element={
          <>
            <AuditLogPage />
            <Location />
          </>
        }
      />
    </Routes>,
    path,
  );
}

const page = (items: AuditEntry[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

describe("AuditLogPage", () => {
  it("lists events with their outcome in words and a link to the transaction", async () => {
    mockFetch({
      "GET /bff/api/audit": page([
        auditEntry({ eventId: "e-2", actorName: "Avery Finance", role: "finance", action: "transaction.create", outcome: "denied", resourceId: undefined, details: {} }),
        auditEntry({ details: { milestoneId: "m-1", milestone: "Home inspection", evidence: "Report received" } }),
      ]),
    });
    renderPage();
    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    expect(within(rows[0]!).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Time",
      "User",
      "Role",
      "Action",
      "Resource",
      "Outcome",
      "Details",
    ]);
    expect(rows[1]).toHaveTextContent("Avery Finance");
    expect(rows[1]).toHaveTextContent("Transaction opened");
    expect(within(rows[1]!).getByText("Denied")).toBeInTheDocument();
    expect(within(rows[2]!).getByRole("link")).toHaveAttribute("href", "/transactions/d-1");
    expect(rows[2]).toHaveTextContent("Milestone completed");
    expect(rows[2]).toHaveTextContent("Report received");
    expect(within(rows[2]!).getByText("Success")).toBeInTheDocument();
  });

  it("reads its filters from the URL and sends them", async () => {
    const fetch = mockFetch({ "GET /bff/api/audit": page([auditEntry()]) });
    renderPage("/audit?actor=u-finance&outcome=denied&from=2026-12-01&to=2026-12-13&page=2");
    await screen.findByRole("table");
    expect(new URL(String(fetch.mock.calls[0]![0]), "http://x").search).toBe(
      "?actor=u-finance&outcome=denied&from=2026-12-01&to=2026-12-13&page=2",
    );
    expect(screen.getByLabelText("User")).toHaveValue("u-finance");
    expect(screen.getByLabelText("Outcome")).toHaveValue("denied");
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");
  });

  it("applies new filters through the URL, back on page 1", async () => {
    mockFetch({ "GET /bff/api/audit": page([auditEntry()]) });
    renderPage("/audit?page=3");
    await screen.findByRole("table");
    await userEvent.selectOptions(screen.getByLabelText("Action"), "milestone.complete");
    await userEvent.selectOptions(screen.getByLabelText("Outcome"), "denied");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.getByLabelText("Location")).toHaveTextContent("?action=milestone.complete&outcome=denied");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Location")).toBeEmptyDOMElement();
  });

  it("pages through the results", async () => {
    mockFetch({ "GET /bff/api/audit": page([auditEntry()], 45) });
    renderPage();
    expect(await screen.findByText("Page 1 of 3")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByLabelText("Location")).toHaveTextContent("?page=2");
  });

  it("says when no events match", async () => {
    mockFetch({ "GET /bff/api/audit": page([]) });
    renderPage();
    expect(await screen.findByText("No events match these filters.")).toBeInTheDocument();
  });

  it("shows an error when the log cannot be read", async () => {
    mockFetch({ "GET /bff/api/audit": { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the audit log");
  });
});
```

In `src/App.test.tsx`, add next to "blocks roles without transaction:create from /transactions/new":

```tsx
  it("blocks roles without audit:read from /audit", async () => {
    mockFetch({ "GET /bff/session": { body: sessionView(finance) } });
    renderApp("/audit");
    expect(await screen.findByText("Your role can't open the audit log.")).toBeInTheDocument();
  });
```

In `src/components/Layout.test.tsx`, admins now hold `audit:read`:

```ts
    expect(navLinks(admin)).toEqual(["Transactions", "Dashboard", "Audit log", "System"]);
```
```ts
    expect(navLinks(admin, { systemStatusPage: false })).toEqual(["Transactions", "Dashboard", "Audit log"]);
```

Run: `npx vitest run src/pages/AuditLogPage.test.tsx src/App.test.tsx src/components/Layout.test.tsx`
Expected: FAIL — `Failed to resolve import "./AuditLogPage"`.

- [ ] **Step 2: Write the page**

Create `src/pages/AuditLogPage.tsx`:

```tsx
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { Fragment, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { AUDIT_ACTIONS, DEMO_DIRECTORY } from "@brokerflow/api-contracts";
import { api, errorMessage, type AuditEntry, type AuditPage } from "../api";
import { actionLabel, EventTime, OutcomeBadge } from "../audit-format";
import { Button, Card, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { roleLabel } from "../format";

const FILTERS = ["actor", "action", "outcome", "from", "to"] as const;
type Filters = Record<(typeof FILTERS)[number], string>;
const NO_FILTERS: Filters = { actor: "", action: "", outcome: "", from: "", to: "" };
const readFilters = (params: URLSearchParams): Filters =>
  Object.fromEntries(FILTERS.map((key) => [key, params.get(key) ?? ""])) as Filters;

const OUTCOMES = [
  ["success", "Success"],
  ["denied", "Denied"],
  ["failure", "Failure"],
] as const;

// The server returns events newest first, a page at a time: the table only renders them.
const features = tableFeatures({});
const column = createColumnHelper<typeof features, AuditEntry>();
const NO_ROWS: AuditEntry[] = [];

function Resource({ entry }: { entry: AuditEntry }) {
  if (entry.resourceType === "transaction" && entry.resourceId) {
    return <Link to={`/transactions/${entry.resourceId}`}>{entry.details.address ?? `Transaction ${entry.resourceId.slice(0, 8)}`}</Link>;
  }
  return <span>{entry.resourceType}</span>;
}

function Details({ details }: { details: Record<string, string> }) {
  const entries = Object.entries(details).filter(([key]) => key !== "milestoneId");
  if (entries.length === 0) return <span className="text-muted">—</span>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-xs">
      {entries.map(([key, value]) => (
        <Fragment key={key}>
          <dt className="text-muted">{key}</dt>
          <dd className="break-words">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

const columns = column.columns([
  column.accessor("occurredAt", { header: "Time", cell: ({ getValue }) => <EventTime value={getValue()} className="whitespace-nowrap" /> }),
  column.accessor("actorName", { header: "User" }),
  column.accessor("role", {
    header: "Role",
    cell: ({ getValue }) => {
      const role = getValue();
      return role ? roleLabel(role) : <span className="text-muted">—</span>;
    },
  }),
  column.accessor("action", { header: "Action", cell: ({ getValue }) => <span title={getValue()}>{actionLabel(getValue())}</span> }),
  column.accessor("resourceType", { id: "resource", header: "Resource", cell: ({ row }) => <Resource entry={row.original} /> }),
  column.accessor("outcome", { header: "Outcome", cell: ({ getValue }) => <OutcomeBadge outcome={getValue()} /> }),
  column.accessor((entry) => entry.details, { id: "details", header: "Details", cell: ({ getValue }) => <Details details={getValue()} /> }),
]);

/** The filter row. It is keyed by the URL, so going back and forward shows the filters in use. */
function AuditFilters({ initial, onApply }: { initial: Filters; onApply: (filters: Filters) => void }) {
  const [draft, setDraft] = useState(initial);
  const set = (key: keyof Filters) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft((current) => ({ ...current, [key]: e.target.value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply(draft);
  };
  return (
    <form role="search" aria-label="Filter the audit log" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-48">
        <label htmlFor="audit-actor" className={labelClass}>
          User
        </label>
        <select id="audit-actor" className={inputClass()} value={draft.actor} onChange={set("actor")}>
          <option value="">All users</option>
          {DEMO_DIRECTORY.map((u) => (
            <option key={u.username} value={`u-${u.username}`}>
              {u.name}
            </option>
          ))}
        </select>
      </div>
      <div className="w-52">
        <label htmlFor="audit-action" className={labelClass}>
          Action
        </label>
        <select id="audit-action" className={inputClass()} value={draft.action} onChange={set("action")}>
          <option value="">All actions</option>
          {AUDIT_ACTIONS.map((action) => (
            <option key={action} value={action}>
              {actionLabel(action)}
            </option>
          ))}
        </select>
      </div>
      <div className="w-36">
        <label htmlFor="audit-outcome" className={labelClass}>
          Outcome
        </label>
        <select id="audit-outcome" className={inputClass()} value={draft.outcome} onChange={set("outcome")}>
          <option value="">All outcomes</option>
          {OUTCOMES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="w-40">
        <label htmlFor="audit-from" className={labelClass}>
          From
        </label>
        <input id="audit-from" type="date" className={inputClass()} value={draft.from} onChange={set("from")} />
      </div>
      <div className="w-40">
        <label htmlFor="audit-to" className={labelClass}>
          To
        </label>
        <input id="audit-to" type="date" className={inputClass()} value={draft.to} onChange={set("to")} />
      </div>
      <Button type="submit" variant="primary">
        Apply
      </Button>
      <Button onClick={() => onApply(NO_FILTERS)}>Clear</Button>
    </form>
  );
}

export function AuditLogPage() {
  const [params, setParams] = useSearchParams();
  const query = params.toString();
  const [data, setData] = useState<AuditPage>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const current = new URLSearchParams(query);
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    api
      .auditLog({ ...readFilters(current), page: Number(current.get("page")) || 1 })
      .then((result) => !cancelled && setData(result))
      .catch((err: unknown) => !cancelled && setError(errorMessage(err)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query]);

  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  function apply(filters: Filters) {
    const next = new URLSearchParams();
    for (const key of FILTERS) if (filters[key]) next.set(key, filters[key]);
    setParams(next);
  }

  function goTo(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(nextPage));
    setParams(next);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.page.total / data.page.pageSize)) : 1;
  const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

  return (
    <>
      <PageHeader title="Audit log" description="Every change, sign-in and refused request, newest first." />
      <AuditFilters key={query} initial={readFilters(params)} onApply={apply} />

      {error && <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the audit log: ${error}`}</p>}
      {loading && !data && <p className="text-muted">Loading audit log…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>No events match these filters.</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-sm">
              <caption className="sr-only">{`Audit events, newest first, page ${data.page.page} of ${totalPages}.`}</caption>
              <thead className="border-b border-line bg-canvas">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => (
                      <th key={header.id} scope="col" className={th}>
                        <table.FlexRender header={header} />
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-line">
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-top">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
            <span className="text-muted">{`Page ${data.page.page} of ${totalPages}`}</span>
            <div className="flex gap-2">
              <Button size="sm" disabled={data.page.page <= 1 || loading} onClick={() => goTo(data.page.page - 1)} aria-label="Previous page">
                Previous
              </Button>
              <Button
                size="sm"
                disabled={data.page.page >= totalPages || loading}
                onClick={() => goTo(data.page.page + 1)}
                aria-label="Next page"
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
```

If `tableFeatures({})` does not type-check with the installed TanStack Table 9, pass the features the page already relies on from `TransactionsPage.tsx` (`tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns: { text: sortFn_text } })`) and leave sorting unused.

- [ ] **Step 3: Add the route and the sidebar link**

`src/App.tsx` — import `AuditLogPage`, and add inside the signed-in routes, after `/transactions/:id`:

```tsx
        <Route
          path="/audit"
          element={
            <RequirePermission permission="audit:read" message="Your role can't open the audit log.">
              <AuditLogPage />
            </RequirePermission>
          }
        />
```

`src/components/Layout.tsx` — import `AuditIcon`, and add to `links` after "New transaction":

```ts
    { to: "/audit", label: "Audit log", icon: <AuditIcon />, show: can("audit:read") },
```

- [ ] **Step 4: Run the app's checks**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web-hydra): add the Audit log page

Compliance, managing brokers and admins get an Audit log link: a table of every
event with filters for user, action, outcome and dates, kept in the URL.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Stack tests — integration, conformance and Cypress

**Files:**
- Create: `tests/integration/src/audit.test.ts`, `tests/cypress/cypress/e2e/audit.cy.ts`

**Interfaces:**
- Consumes: everything above, running in the stack.

- [ ] **Step 1: Rebuild and start the stack**

Run: `source "<env.sh>" && npm run build && npm run stack:up && npm run stack:ps`
Expected: every container healthy, `minio-init` exited (0). transaction-go logs no `audit relay failed` once compliance-node is up.

- [ ] **Step 2: Write the integration tests**

Create `tests/integration/src/audit.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import type { AuditEntry, Transaction } from "@brokerflow/api-contracts";
import { create, gateway, login, newTransaction, tokenFor } from "./client.js";

/** Polls until probe returns a value: the outbox relay delivers within about a second. */
async function eventually<T>(probe: () => Promise<T | undefined>, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`not seen within ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const today = () => new Date().toISOString().slice(0, 10);

describe("audit trail", () => {
  it("shows creating a transaction and completing a milestone in its activity within 5 s", async () => {
    const created: Transaction = (await create("coordinator", newTransaction())).body;
    const token = await tokenFor("coordinator");
    const first = created.milestones[0]!; // earnest money: no dependencies
    const done = await gateway(`/transactions/${created.id}/milestones/${first.id}/complete`, { token, body: { evidence: "Receipt 42" } });
    expect(done.status).toBe(200);

    const items = await eventually(async () => {
      const res = await gateway<{ items: AuditEntry[] }>(`/transactions/${created.id}/activity`, { token });
      return res.body.items?.length === 2 ? res.body.items : undefined;
    });
    expect(items.map((e) => e.action)).toEqual(["milestone.complete", "transaction.create"]);
    expect(items[0]).toMatchObject({
      source: "transaction-go",
      actorId: "u-coordinator",
      actorName: "Casey Coordinator",
      role: "coordinator",
      outcome: "success",
      resourceType: "transaction",
      resourceId: created.id,
      details: { milestoneId: first.id, milestone: first.title, evidence: "Receipt 42" },
    });
    expect(items[1]!.details).toMatchObject({ address: created.propertyAddress });
  });

  it("answers 404 for another agent's transaction activity", async () => {
    const other: Transaction = (await create("coordinator", newTransaction())).body;
    expect((await gateway(`/transactions/${other.id}/activity`, { token: await tokenFor("agent") })).status).toBe(404);
  });

  it("opens the audit log only to compliance, the managing broker and admin", async () => {
    expect((await gateway("/audit", { token: await tokenFor("coordinator") })).status).toBe(403);
    for (const username of ["compliance", "broker", "admin"]) {
      expect((await gateway("/audit", { token: await tokenFor(username) })).status).toBe(200);
    }
  });

  it("records sign-ins and refused requests", async () => {
    await login("finance");
    const refused = await gateway("/transactions", { token: await tokenFor("finance"), body: newTransaction() });
    expect(refused.status).toBe(403);

    const reader = await tokenFor("compliance");
    const newest = (query: string) =>
      eventually(async () => {
        const res = await gateway<{ items: AuditEntry[] }>(`/audit?actor=u-finance&from=${today()}&${query}`, { token: reader });
        return res.body.items?.[0];
      });
    expect(await newest("action=auth.login&outcome=success")).toMatchObject({ source: "gateway", actorName: "Avery Finance", resourceType: "session" });
    expect(await newest("action=transaction.create&outcome=denied")).toMatchObject({ role: "finance", resourceType: "transaction" });
  });
});
```

Run: `npm run test:integration`
Expected: PASS, 69 tests (65 + 4).

- [ ] **Step 3: Run the contract checks**

Run: `npm run test:contract`
Expected: static checks PASS; conformance lists 13 calls, including `ComplianceService.recordAuditEvents: reply` and `ComplianceService.listAuditEvents: reply` or `declared exception ValidationError`.

- [ ] **Step 4: Write the Cypress spec**

Create `tests/cypress/cypress/e2e/audit.cy.ts`:

```ts
import { isoDate } from "../support/dates";

describe("audit trail", () => {
  it("shows a completed milestone in the transaction's Activity and in the Audit log", () => {
    const address = `${Date.now() % 100000} Audit Lane`;

    cy.login("coordinator");
    cy.get('nav[aria-label="Main"]').contains("a", "New transaction").click();
    cy.get("#f-propertyAddress").type(address);
    cy.get("#f-office").type("Downtown");
    cy.get("#f-acceptedDate").type(isoDate(0));
    cy.get("#f-closingDate").type(isoDate(45));
    cy.get("#f-parties-0-name").type("Alex Buyer");
    cy.get("#f-parties-0-email").type("alex@example.com");
    cy.get("#f-parties-1-name").type("Sam Seller");
    cy.contains("button", "Create transaction").click();
    cy.contains("h1", address);

    cy.contains('ol[aria-label="Milestones"] > li', "Earnest money deposit").within(() => {
      cy.contains("button", "Mark done").click();
      cy.get('input[id$="-evidence"]').type("Receipt 77");
      cy.contains("button", "Confirm").click();
    });
    // The relay delivers within about a second; Activity reloads 2 s after the change.
    cy.get('ol[aria-label="Activity"]', { timeout: 10_000 }).should(
      "contain",
      "Casey Coordinator completed Earnest money deposit · Evidence: Receipt 77",
    );
    cy.get('ol[aria-label="Activity"]').should("contain", "Casey Coordinator opened this transaction");
    cy.logout();

    cy.login("compliance");
    cy.get('nav[aria-label="Main"]').contains("a", "Audit log").click();
    cy.contains("h1", "Audit log");
    cy.get("#audit-action").select("Milestone completed");
    cy.contains("button", "Apply").click();
    cy.location("search").should("contain", "action=milestone.complete");
    cy.contains("tr", "Receipt 77").should("contain", "Casey Coordinator").and("contain", "Success");
  });

  it("gives finance no Audit log", () => {
    cy.login("finance");
    cy.get('nav[aria-label="Main"]').should("not.contain", "Audit log");
    cy.visit("/audit");
    cy.contains("Your role can't open the audit log.");
  });
});
```

Run: `npm run e2e -w @brokerflow/tests-cypress`
Expected: PASS, 11 tests (9 + 2).

- [ ] **Step 5: Commit**

```bash
git add tests/integration/src/audit.test.ts tests/cypress/cypress/e2e/audit.cy.ts
git commit -m "test: cover the audit trail end to end

Integration tests for activity, scope, audit:read and gateway events; a Cypress
spec from a completed milestone to the Audit log.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Grafana panels, ADR-009, runbook and README

**Files:**
- Create: `docs/adr/ADR-009-audit-trail-outbox.md`
- Modify: `deploy/podman/grafana/dashboards/brokerflow-services.json`, `docs/runbook.md`, `README.md`

- [ ] **Step 1: Add the Grafana "Audit trail" row**

Run from the repo root:

```bash
node -e '
const fs = require("fs");
const file = "deploy/podman/grafana/dashboards/brokerflow-services.json";
const d = JSON.parse(fs.readFileSync(file, "utf8"));
const base = d.panels[0];
const panel = (id, title, description, x, targets) => ({
  ...structuredClone(base), id, title, description, gridPos: { x, y: 25, w: 12, h: 8 },
  fieldConfig: { ...structuredClone(base.fieldConfig), defaults: { ...structuredClone(base.fieldConfig.defaults), unit: "short" } },
  targets: targets.map(([refId, expr, legendFormat]) => ({ refId, datasource: base.datasource, expr, legendFormat, range: true })),
});
d.panels.push(
  { id: 7, type: "row", title: "Audit trail", collapsed: false, gridPos: { x: 0, y: 24, w: 24, h: 1 }, panels: [] },
  panel(8, "Audit outbox", "Audit events waiting to reach compliance-node, and those it rejected, per service. Waiting should spike briefly and return to 0; rejected should stay 0 (runbook: Audit trail).", 0, [
    ["A", "sum by (service_name) (audit_outbox_pending{service_name=~\"$service\"})", "{{service_name}} waiting"],
    ["B", "sum by (service_name) (audit_outbox_failed{service_name=~\"$service\"})", "{{service_name}} rejected"],
  ]),
  panel(9, "Audit delivery problems", "Failed relay attempts and audit events the gateway dropped, per 5 minutes. Both should stay 0.", 12, [
    ["A", "sum by (service_name) (increase(audit_relay_errors_total{service_name=~\"$service\"}[5m]))", "{{service_name}} relay errors"],
    ["B", "sum by (service_name) (increase(audit_queue_dropped_total{service_name=~\"$service\"}[5m]))", "{{service_name}} dropped"],
  ]),
);
fs.writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
'
git diff --stat deploy/podman/grafana/dashboards/brokerflow-services.json
```

Expected: only insertions (the file keeps its 2-space layout and final newline).

- [ ] **Step 2: Write ADR-009**

Create `docs/adr/ADR-009-audit-trail-outbox.md`:

```markdown
# ADR-009: Audit trail through a transactional outbox

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

The requirements doc asks for a persisted audit trail of who did what (demo step 18), owned by
Compliance & Documents (compliance-node). The changes happen in other services' databases: today
transaction-go; slices 2–4 add backoffice-go, property-go, partner-python and commission-node.
Calling compliance-node in the same request as a change would either lose events (the change commits,
the call fails) or make every change depend on compliance-node being up. The doc lists event streaming
as a "Future Kafka Extension"; the stack has no message broker.

## Decision

- **A transactional outbox in each service that changes data.** The service records the change's audit
  event with `audit.Record` in the same database transaction, into its own `audit_outbox` table. If the
  change commits, so does its event; if it rolls back, the event goes with it.
- **A relay.** `audit.Relay` (Go kit) reads up to 100 unsent rows every second with
  `FOR UPDATE SKIP LOCKED`, so replicas never send the same row, sends them with
  `ComplianceService.recordAuditEvents`, and deletes them once stored. A full batch is followed at once
  by the next. Failures back off from 1 s to 30 s with jitter. If compliance-node rejects a batch as
  invalid, the relay sends it one event at a time; rejected events get `failed_at` and `error`, are
  logged at error level, and are never sent again.
- **Stored once.** compliance-node inserts each batch in one transaction with
  `ON CONFLICT (event_id) DO NOTHING`: delivery is at least once, each event is stored once.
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
- Every service that changes data needs the outbox table and the relay. The Go kit has them now; the
  Node.js and Python kits get them in slices 4 and 3. compliance-node's own changes insert into
  `audit_events` directly, in the same transaction.
- The outbox is the usual first step towards Kafka: the relay would publish to a topic instead of
  calling Thrift.
- The gateway's own events can be lost in a crash. That is acceptable for sign-in and refusal records,
  and every loss shows in logs and metrics.
- Operators watch `audit_outbox_pending`, `audit_outbox_failed`, `audit_relay_errors_total` and
  `audit_queue_dropped_total` (Grafana's "Audit trail" row; runbook "Audit trail").
```

- [ ] **Step 3: Add the runbook section**

In `docs/runbook.md`, change `npm run test:integration                  # 65 tests` to `# 69 tests`, mention the trail in "Checking it works" (append to the paragraph after the code block: "Its **Activity** section lists who did what; compliance, broker and admin also see **Audit log**."), and add after the "Telemetry" section:

```markdown
## Audit trail

Every change and sign-in ends up in `compliance.audit_events` (ADR-009). The table is append-only:
UPDATE, DELETE and TRUNCATE fail, even for its owner.

- **Where events come from.** transaction-go writes each change's event to its own
  `transaction.audit_outbox` table in the same database transaction, and its relay hands the events to
  compliance-node within about a second. The gateway sends sign-ins, refreshes, sign-outs, refused
  requests and failed changes itself.
- **Reading the trail.** In the app: a transaction's **Activity** section, or **Audit log** in the
  sidebar (compliance, broker, admin). Over the API: `GET /api/v3/transactions/{id}/activity` and
  `GET /api/v3/audit?actor=&action=&outcome=&from=&to=` (dates are UTC days; `to` includes its day).
- **Grafana, "Audit trail" row.** *Audit outbox*: events waiting (spikes briefly, then 0) and events
  compliance-node rejected (stays 0). *Audit delivery problems*: relay errors and gateway drops (both 0).
- **The backlog keeps growing.** compliance-node is down or unreachable. Check `npm run stack:ps` and
  `podman compose logs compliance-node`; transaction-go logs `audit relay failed` with the cause.
  Changes keep working, and the backlog drains by itself once compliance-node is back.
- **Rejected events.** List them with
  `podman compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d brokerflow -c "SELECT event_id, action, error FROM transaction.audit_outbox WHERE failed_at IS NOT NULL"'`.
  The error names the bad field. Fix the code that recorded the event; to send the rows again, set
  their `failed_at` back to NULL.
- **Gateway drops.** Each one is logged at error level as `audit event dropped`, with the event and the
  reason (queue full, rejected, or not sent before shutdown): `podman compose logs gateway | grep "audit event dropped"`.
```

- [ ] **Step 4: Update the README**

In `README.md`:
- "Demo users": the "Can do" cells become `Read all transactions; Audit log` (`compliance`) and `Read all transactions; System status; Audit log` (`broker`, `admin`).
- "URLs": the Grafana row's text becomes `Grafana: the **BrokerFlow services** dashboard, with its Audit trail row` (keep the port).
- The services table: compliance-node's description ends `…, audit events (append-only audit trail)`.
- The paragraph under "Commands": the critical-logic list in parentheses gains "the Go kit's `audit` package" after `services/transaction-go/internal/domain`.

- [ ] **Step 5: Run the docs and tools checks, then commit**

Run: `npm run test:tools && npm run lint`
Expected: PASS.

```bash
git add deploy/podman/grafana/dashboards/brokerflow-services.json docs/adr/ADR-009-audit-trail-outbox.md docs/runbook.md README.md
git commit -m "docs: ADR-009, the runbook's Audit trail section and Grafana panels

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Final verification

**Files:** none new; fixes go in the task they belong to.

- [ ] **Step 1: Run every gate on the finished branch**

Run, from the repo root with the stack up:

```bash
npm run lint
npm test
npm run test:tools
npm run test:integration
npm run test:contract
npm run e2e -w @brokerflow/tests-cypress
```

Expected: lint 21/21 tasks; `npm test` all tasks green with the Go kit gate printing `critical audit:` ≥ 90%; integration 69/69; conformance 13 calls; Cypress 11/11.

- [ ] **Step 2: Check the metric names Prometheus sees**

Run: `curl -s http://127.0.0.1:9090/api/v1/label/__name__/values | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).data.filter(n=>n.startsWith('audit_'))))"`
Expected: `audit_outbox_pending` and `audit_outbox_failed` (the counters appear once they first count). If a name differs (for example a unit suffix), fix the Grafana queries in Task 12's file to match.

- [ ] **Step 3: Stop compliance-node and watch the outbox (acceptance 5)**

1. `podman compose stop compliance-node`.
2. Sign in as `coordinator` at http://127.0.0.1:8080 (built-in browser), open a transaction and complete a milestone: it succeeds; Activity shows "Activity isn't available right now." with Retry.
3. transaction-go logs `audit relay failed`; after a scrape or two, Grafana's *Audit outbox* panel shows 1 waiting and *Audit delivery problems* shows relay errors; `audit_relay_errors_total` now appears in Step 2's list.
4. `podman compose start compliance-node`; within the next backoff pause the event arrives: Retry shows it in Activity, and the waiting line drops to 0.

- [ ] **Step 4: Look at the screens**

In the built-in browser, at 1280×800 and at 375×812: the transaction page's Activity section (sentence rows, outcome words, Show more), the Audit log as `compliance` (filters in one row, table, paging, empty state), and the Audit log link missing for `finance`. Fix anything clipped or overlapping.

- [ ] **Step 5: Finish the branch**

Use superpowers:finishing-a-development-branch: confirm the suite is green, then offer the user to merge locally, push and open a pull request, or keep the branch.
