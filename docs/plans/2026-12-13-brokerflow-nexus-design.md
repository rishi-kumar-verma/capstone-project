> **Superseded** by [the realignment design](2026-12-13-brokerflow-nexus-realignment-design.md) (requirements doc realignment, 2026-12-13). Kept as history.

# BrokerFlow Nexus — Monorepo & Podman Design

- **Date:** 2026-12-13
- **Status:** Approved (design), first build pass in progress
- **Source:** BrokerFlow Nexus SRS (sections 1.1–3.2, read from screenshots), with Java removed

## 1. Purpose

BrokerFlow Nexus turns an accepted offer into a controlled, auditable transaction through closing and
commission payout. This capstone demonstrates a polyglot service architecture with an IDL-first contract,
a React UI behind a Koa BFF, containerized runtime, observability hooks and automated quality gates.

This document fixes the architecture of the monorepo and the scope of the **first build pass**:
the full skeleton plus one working vertical slice (deal timeline). The team builds the remaining
features on top of the patterns established here.

## 2. Changes to the SRS

| SRS location | Original | New |
|---|---|---|
| 1.3 Objectives, bullet 1 | Go, Java/Spring Boot, Python, and Node.js | "Build 5 bounded modules/services using **Go, Python, and Node.js**." |
| 1.3 Objectives, bullet 5 | Docker and Kubernetes or Podman | "Achieve repeatable local deployment **from a single monorepo using Podman (podman compose)**, with optional Nimbus/AppDomain adapters." |
| 2.3 Assumptions | — | Add: "All services, contracts, UI, deployment files and tests live in **one monorepo**." |
| 3.1 Services row | Go + Spring Boot + Python + Node.js | **Go + Python + Node.js** |
| 3.1 Runtime row | Docker + Kubernetes or Podman | **Podman (podman compose)**; the compose file also runs under `docker compose` |
| 3.1 Observability row | Datadog-first instrumentation | unchanged |
| 3.2 row 2 | Compliance & Documents — Java / Spring Boot | Compliance & Documents — **Python** |
| 3.2 row 5 | (not visible in source) | **Agent & Office Operations — Go** (assumption, see §15) |

No other SRS requirement changes. Section 1.5 (Out of Scope) applies unchanged.

## 3. Logical architecture (SRS 3.1)

| Layer | Technology | Lives in | Responsibility |
|---|---|---|---|
| Experience | React (Vite) | `apps/web` | Role workspaces, deal timeline, (later) document review, payout workbench, reports |
| Web / BFF | Node.js + Koa | `apps/bff` | Serves static assets, server-side sessions, view composition, feature flags, APIv3 client |
| Edge | APIv3-style gateway, Node.js + Koa | `apps/gateway` | HTTP+JSON → Thrift translation, AuthN/AuthZ, telemetry, experiments |
| Services | Go, Python, Node.js | `services/*` | Domain logic in independently owned bounded contexts |
| Contracts | Thrift IDL + generated code | `idl/`, `packages/contracts-*` | Source of truth for service types and operations |
| Runtime | Podman + podman compose | `deploy/podman` | Repeatable local deployment and health management |
| Platform-ready | Service descriptors | `services/*/service.yaml`, `apps/*/service.yaml` | Neutral manifests a Nimbus/AppDomain adapter can translate |
| Observability-ready | Datadog tracing libraries + JSON logs | `packages/platform-*` | Traces, logs, metrics hooks; agent optional |

Request path: **browser → BFF → gateway → service(s) → Postgres**. The browser only ever talks to the BFF.
Services are never exposed outside the compose network.

## 4. Service decomposition (SRS 3.2, Java removed)

| # | Service (folder) | Language | Responsibilities | Owned records | Port | DB schema |
|---|---|---|---|---|---|---|
| 1 | Deal Orchestrator (`services/deal-orchestrator`) | Go | Transaction lifecycle, milestone templates, deadline rules, status transitions | Transaction, Milestone, Party | 9101 | `deal` |
| 2 | Compliance & Documents (`services/compliance-documents`) | Python | Checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock | Document, Checklist, Review, AuditEvent | 9102 | `compliance` |
| 3 | Partner Coordination (`services/partner-coordination`) | Python | Partner assignment, callback simulation, SLA monitoring, retry/idempotency | PartnerTask, CallbackStatus | 9103 | `partner` |
| 4 | Commission & Payout (`services/commission-payout`) | Node.js (TypeScript) | Commission plans, split/cap/deduction engine, approvals, payout instruction mock | CommissionPlan, Calculation, Payout | 9104 | `commission` |
| 5 | Agent & Office Ops (`services/agent-office-ops`) | Go | Agent onboarding, license tracking, office setup, operational reports | Agent, License, Office | 9105 | `agentops` |

Edge and web tier: gateway on 8081, BFF (serving the React app) on 8080.

## 5. Repository layout

```
/                              repo root (package name: brokerflow-nexus)
├─ idl/                        common.thrift + one .thrift per service
├─ packages/
│  ├─ contracts-go/            generated Go code (DO NOT EDIT) + go.mod
│  ├─ contracts-py/            generated Python code (DO NOT EDIT) + pyproject.toml
│  ├─ contracts-ts/            generated JS + .d.ts (DO NOT EDIT) + package.json
│  ├─ platform-go/             Go service bootstrap: config, Thrift-over-HTTP server, health, logging, tracing, Postgres
│  ├─ platform-py/             same for Python
│  └─ platform-ts/             same for Node (used by commission-payout, gateway, bff)
├─ services/<name>/            one folder per service (table §4), each with service.yaml + Containerfile + migrations/
├─ apps/web | apps/bff | apps/gateway
├─ e2e/                        Cypress
├─ deploy/podman/              compose.yaml, postgres/init.sh
├─ deploy/platform/            service-descriptor JSON schema + validator
├─ tools/                      thrift compiler Containerfile, codegen + quality-gate scripts
├─ docs/                       specs, plans, runbooks
├─ package.json · pnpm-workspace.yaml · turbo.json   (Node workspace + task runner)
├─ go.work                                            (Go workspace)
└─ pyproject.toml                                     (uv workspace)
```

**Task running.** Every package — including Go and Python ones — has a `package.json` whose scripts
(`build`, `test`, `lint`, `typecheck`) call the native tool (`go`, `uv`, `tsc`, `vitest`). Turborepo
runs them across the repo with caching: `pnpm build`, `pnpm test`, `pnpm lint`, and
`pnpm turbo run test --filter=...[origin/main]` for changed-only runs.

**Go modules** use the module path prefix `brokerflow/…` and `replace` directives to sibling folders, so
they build both in the `go.work` workspace and inside container builds without a module proxy.

## 6. Contracts and code generation

- `idl/common.thrift` defines: `RequestContext {requestId, userId, role}`, paging (`PageRequest`,
  page info), money as `i64` minor units + ISO currency code, dates as ISO-8601 `string` (`YYYY-MM-DD`),
  the exceptions `NotFound`, `ValidationError` (with field errors), `Conflict`, and
  `service HealthService { HealthStatus health() }`.
- Each domain service `extends common.HealthService`. Every business method takes `RequestContext`
  as its first argument (named `rc`; `ctx` collides with Go's context parameter); services trust it because only the gateway can reach them.
- `pnpm codegen` builds a pinned Thrift compiler image (`tools/thrift/Containerfile`, Apache Thrift
  **0.25.0** built from source) once, then runs it with Podman (falling back to Docker) to generate
  Go, Python and `js:node,es6,ts` code into `packages/contracts-*`.
- Generated code is **committed**. CI regenerates and fails on any diff, which enforces the SRS rule
  "generated clients must not be manually edited". Runtime libraries are pinned to the same Thrift version.

## 7. Communication and errors

- **Transport:** Thrift binary protocol over HTTP — `POST /thrift` on each service. Each service also
  serves `GET /healthz` (process up) and `GET /readyz` (database reachable) for container health checks.
- **Gateway mapping:** hand-written REST routes under `/api/v3`, never a generic pass-through, so the
  public JSON shape stays stable when IDL changes. `NotFound → 404`, `ValidationError → 400` (with
  field errors), `Conflict → 409`, transport failure/timeouts → `503`, anything else → `500`.
  Every response carries `X-Request-Id`; the gateway generates it if absent and forwards it in
  `RequestContext` and as an HTTP header.
- **Idempotency:** `POST` routes accept an `Idempotency-Key` header, passed as `requestId`; services
  return the original result for a repeated key.
- **Timeouts:** gateway → service calls time out after 5 s (configurable).

## 8. Authentication, authorization, sessions

- **Roles** (SRS 2.1): `coordinator`, `compliance`, `finance`, `office_manager`.
- **Demo users:** one per role, defined in the gateway. Their shared dev password comes from
  `DEMO_USER_PASSWORD` (set in `deploy/podman/.env`, example in `.env.example`); never hard-coded.
- **Gateway:** `POST /api/v3/auth/login` returns an HS256 JWT (8 h, claims `sub`, `name`, `role`)
  signed with `JWT_SECRET`. Every other route requires a valid token and declares its allowed roles.
- **BFF:** `POST /bff/login` calls the gateway, stores the JWT in a **server-side session**
  (in-memory store for this pass; Redis later for multiple replicas) and sets an `httpOnly`,
  `SameSite=Strict` session cookie. The browser never sees the JWT. `POST /bff/logout`,
  `GET /bff/session`.
- **Experiments (gateway):** a config list of experiments; each user is bucketed deterministically by
  hashing user id + experiment name; assignments returned in an `X-Experiments` header.
- **Feature flags (BFF):** read from `apps/bff/flags.json`, overridable by env; exposed at `GET /bff/flags`.

## 9. Data

- One **PostgreSQL 16** container. `deploy/podman/postgres/init.sh` creates, per service, a schema and
  a login role that owns it; `PUBLIC` is revoked, so a service cannot read another service's schema.
- Each service connects with its own `DATABASE_URL` and runs its migrations at startup — plain SQL files
  in `migrations/`, applied by **goose** (Go), **yoyo-migrations** (Python), **node-pg-migrate** (Node).
- First pass: Deal Orchestrator gets its full slice tables; every other service gets one initial
  migration with its primary owned table (Document, PartnerTask, CommissionPlan, Agent) built from the
  SRS 2.2 minimum attributes, so the pattern is in place.

## 10. Observability (Datadog-first)

- Tracing libraries: `dd-trace-go` (Go), `ddtrace` (Python, optional `datadog` extra installed in images),
  `dd-trace` (Node). Wired in every service, **disabled by default** (`DD_TRACE_ENABLED=false`).
- Unified service tagging via `DD_SERVICE`, `DD_ENV`, `DD_VERSION`.
- Structured JSON logs everywhere (`slog`, `logging` + JSON formatter, `pino`) with `request_id` and,
  when tracing is on, Datadog trace/span ids.
- `podman compose --profile datadog up` adds the Datadog Agent (needs `DD_API_KEY`, `DD_SITE` in `.env`).
- Dashboards, synthetics and alert hooks are out of scope for this pass.

## 11. Platform descriptors (Nimbus/AppDomain-ready)

SRS 1.5 requires manifests and interfaces even though real Nimbus deployment is optional. The Nimbus
schema is not available, so each deployable unit has a neutral `service.yaml`:

```yaml
apiVersion: brokerflow.platform/v1
kind: ServiceDescriptor
metadata: { name: deal-orchestrator, owner: deals, tier: domain }
spec:
  image: brokerflow/deal-orchestrator
  language: go
  port: 9101
  protocol: thrift-http        # or http for gateway/bff
  health: { liveness: /healthz, readiness: /readyz }
  datastore: { kind: postgres, schema: deal }
  env: [DATABASE_URL, DD_SERVICE, DD_ENV, DD_VERSION, DD_TRACE_ENABLED]
  resources: { cpu: 250m, memory: 256Mi }
  routes: []                   # AppDomain-style public routes; only bff/gateway declare any
```

`deploy/platform/service-descriptor.schema.json` defines the format; `pnpm validate:descriptors`
checks every descriptor in CI. A future Nimbus adapter maps this format to the real Nimbus manifest.

## 12. Runtime (Podman)

- One multi-stage `Containerfile` per service/app; final images run as a non-root user and declare a
  `HEALTHCHECK`. The BFF image also contains the built React app.
- `deploy/podman/compose.yaml` runs: `postgres`, the 5 services, `gateway`, `bff`
  (+ `datadog-agent` under the `datadog` profile). Services start after Postgres is healthy.
- Host ports: `8080` (BFF + UI), `8081` (gateway, for API testing), `55432` (Postgres, for local tools).
  Service ports are internal only.
- Commands: `pnpm stack:up` (`podman compose -f deploy/podman/compose.yaml up -d --build`),
  `pnpm stack:down`, `pnpm stack:logs`. The same file works with `docker compose`.
- Prerequisites: Podman with a running Podman machine (WSL2 on Windows) and a compose provider.

## 13. Vertical slice: deal timeline (Deal Orchestrator)

**Thrift (`idl/deal.thrift`):** `createDeal`, `getDeal`, `listDeals`, `completeMilestone`, plus `health`.

**Deal (Transaction)** — SRS 2.2: id, property address, office, coordinator (user id), accepted date,
closing date, status, parties. **Party:** role (`buyer`, `seller`, `buyer_agent`, `listing_agent`,
`lender`), name, email, organization. **Milestone** — SRS 2.2: type, due date, owner role, status,
dependencies, evidence note.

**Create rules**
- Closing date must be at least 14 days after accepted date; property address and office required;
  at least one buyer and one seller.
- Milestones generated from the standard template (A = accepted date, C = closing date), due dates
  clamped to [A, C]:

| Milestone | Due | Owner role | Depends on |
|---|---|---|---|
| Earnest money deposit | A + 3 days | coordinator | — |
| Home inspection | A + 10 days | coordinator | — |
| Appraisal | A + 21 days | coordinator | — |
| Financing approval | C − 10 days | coordinator | Appraisal |
| Final walkthrough | C − 1 day | coordinator | Home inspection |
| Closing | C | coordinator | all five above |

**Status transitions**
- Deal: `ACTIVE` on create → `CLOSED` when the Closing milestone is completed. (`CANCELLED` exists in
  the IDL; cancel flow is later.)
- Milestone: `PENDING` → `DONE`. Completing a milestone whose dependencies are not all `DONE` raises
  `Conflict`. Completing a `DONE` milestone again is a no-op (idempotent).

**Milestone health — FR-DL-06 (due dates and dependencies; partner SLAs come with Partner Coordination).**
Computed at read time against today's date:
- `DONE` milestones: health `COMPLETE`.
- `OVERDUE`: not done and due date < today.
- `AT_RISK`: not done and (due within the next 2 days, or any dependency is `OVERDUE`).
- `ON_TRACK`: otherwise.
- Deal summary: counts of done / at-risk / overdue milestones.

**Gateway routes:** `GET /api/v3/deals` (all roles; filters `status`, `q`, paging),
`POST /api/v3/deals` (coordinator), `GET /api/v3/deals/:id` (all roles),
`POST /api/v3/deals/:id/milestones/:milestoneId/complete` (coordinator),
`GET /api/v3/system/health` (all roles; health of the 5 services).

**BFF:** `/bff/api/*` forwards to the gateway with the session's token; composition endpoint
`GET /bff/views/deal/:id` returns deal + milestones + summary + flags in one call.

**UI:** login (pick a demo user) → deals list → new deal form (coordinator only) → deal detail with a
milestone timeline showing due date, owner, dependencies, health badge and "Mark done" →
system status page showing all 5 services.

## 14. Quality gates

| Level | Tooling | Scope in first pass |
|---|---|---|
| Unit | `go test`, `pytest`, `vitest` | Milestone template, health rules, status transitions, gateway error mapping, RBAC, BFF session, UI components |
| Integration | real Postgres via `TEST_DATABASE_URL` (skipped if unset; provided in CI) | Deal store + migrations |
| Contract | codegen drift check; per-service Thrift round-trip test (generated client ↔ processor over HTTP) | All 5 services |
| End-to-end | Cypress against the compose stack | Login → create deal → timeline → mark milestone done |
| Coverage | ≥ 70 % lines per package (generated code excluded) | Enforced in CI |
| Lint | `go vet` + `gofmt`, `ruff`, `eslint` + `tsc --noEmit` | All packages |
| Descriptors | `pnpm validate:descriptors` | All `service.yaml` |

**CI:** GitHub Actions — install → codegen drift → lint → unit/integration tests with coverage
(Postgres service container) → descriptor validation → build images → bring the stack up → Cypress.
(If the company uses GitLab or Azure DevOps, the same steps port directly.)

## 15. Assumptions and open points

- SRS row 3.2 #5 was not visible; assumed **Agent & Office Operations in Go**, derived from SRS 1.4 and
  the Office Manager role. Change the language here if the SRS says otherwise.
- "Hydra-style" (React) and "APIv3-style" (gateway) are internal conventions not described in the
  available pages; this design uses a plain Vite React app and a `/api/v3` REST façade.
- Nimbus/AppDomain manifest format unknown → neutral descriptors (§11).
- Repository host assumed GitHub for CI.

## 16. Not in this pass

Features of Compliance & Documents, Partner Coordination, Commission & Payout and Agent & Office Ops
beyond health + first migration; notifications; search and export; document upload storage;
Kubernetes manifests; Datadog dashboards/synthetics/alerts; Redis session store; deal cancel flow.
