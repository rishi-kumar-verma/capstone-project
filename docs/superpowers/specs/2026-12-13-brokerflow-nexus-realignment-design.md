# BrokerFlow Nexus — Realignment to the Requirements Doc

Status: draft for review · 2026-12-13
Source of truth: [`docs/requirements/brokerflow-nexus.md`](../../requirements/brokerflow-nexus.md) (the "doc").
Supersedes: [`2026-12-13-brokerflow-nexus-design.md`](2026-12-13-brokerflow-nexus-design.md), which was built from the screenshot SRS.

## 1. Purpose

The first pass followed the screenshot SRS. The project owner has since supplied the full requirements doc and decided that it wins wherever the two disagree. This design brings the repository in line with the doc in three phases, and specifies phase 1 in detail.

Decisions already taken by the owner:

- **Order:** phase 1 realigns the foundation, phase 2 builds the doc's demo flow, phase 3 adds Kubernetes.
- **Package manager:** npm workspaces + Turborepo, so the doc's install commands work as written.
- **"React Hydra UI":** the web app's name, not a component library. The app lives in `apps/web-hydra`.

Where the doc is explicit, it is followed without further discussion: service languages, folder layout, OpenTelemetry/Jaeger/Prometheus/Grafana instead of Datadog, Jest for Node.js, Redis and MinIO, seven roles, 80%/90% coverage gates, Buildah image builds.

## 2. Phases

| Phase | Outcome |
|---|---|
| **1 — Realign** (this spec) | Doc layout and stack; 6 services in the doc's languages; Redis, MinIO and the observability stack running; 7 roles with a permission matrix and refresh tokens; the existing transaction slice working end to end; all doc quality gates enforced in CI; 8 ADRs written. |
| 2 — Demo flow | The doc's 19-step demo flow, built as vertical slices across the services, each with Cypress coverage; persisted audit trail; p95 latency checks. |
| 3 — Kubernetes | Helm chart (generated from the service descriptors), ArgoCD application, Terraform, TLS at the ingress, encrypted secrets, autoscaling and rolling updates. |

Phases 2 and 3 get their own specs and plans.

## 3. Repository layout (phase 1)

| Today | After phase 1 | Notes |
|---|---|---|
| `apps/web` | `apps/web-hydra` | Rebuilt with the doc's frontend libraries (§9). |
| `apps/bff` | `apps/web-server` | Koa web server (BFF). |
| `apps/gateway` | `platform/gateway` | Node.js API gateway. |
| `services/deal-orchestrator` | `services/transaction-go` | Renamed domain: deal → transaction (§5). |
| `services/compliance-documents` (Python) | `services/compliance-node` | Rewritten in Node.js/TypeScript. |
| — | `services/property-go` | New Go service. |
| `services/partner-coordination` (Starlette) | `services/partner-python` | Moved to FastAPI. |
| `services/commission-payout` | `services/commission-node` | |
| `services/agent-office-ops` | `services/backoffice-go` | The doc confirms Go. |
| `idl/` | `contracts/thrift/` | IDL only. |
| `packages/contracts-{go,py,ts}` | `contracts/{go,python,node}` | Generated code, one package per language. |
| — | `contracts/api` | Zod schemas and types for the public REST API, shared by the gateway and web-hydra. |
| `packages/platform-{go,py,ts}` | `platform/observability/{go,python,node}` | Per-language service kit: server bootstrap, `/healthz` `/readyz`, logging, OpenTelemetry, database pool. Almost all of it is operational plumbing, so it sits under observability rather than adding a folder the doc does not list. |
| — | `platform/security` | Node.js: JWT, refresh tokens, password hashing, permission matrix (`permissions.json`). |
| `deploy/podman/compose.yaml` | `compose.yaml` (repo root) | So `podman compose up -d` works from the root, as the doc says. Its supporting files (Postgres init, collector, Prometheus and Grafana config) stay in `deploy/podman/`. |
| `deploy/podman/.env.example` | `.env.example` (repo root) | See §11. |
| `deploy/platform/` | `deploy/descriptors/` | Service descriptor schema; phase 3 generates Helm values from the descriptors. |
| `e2e/` | `tests/cypress` | |
| — | `tests/integration`, `tests/contract` | §12. |
| `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.npmrc` | `package.json` `workspaces`, `package-lock.json` | npm workspaces + Turborepo. |
| `docs/srs-changes.md` | removed | Replaced by the requirements doc. The first-pass spec and plan stay as history, marked superseded. |

`deploy/kubernetes`, `deploy/helm` and `deploy/terraform` are created in phase 3, not as empty folders now.

Workspaces: npm (`apps/*`, `services/*-node`, `platform/gateway`, `platform/security`, `platform/observability/node`, `contracts/node`, `contracts/api`, `tests/*`), Go (`go.work`: the three Go services, `platform/observability/go`, `contracts/go`), uv (`services/partner-python`, `platform/observability/python`, `contracts/python`). Turborepo drives build, lint, test across all three, as today.

## 4. Services

| Service | Language | Port | Schema / role | Owned records (doc) | Phase 1 content |
|---|---|---|---|---|---|
| transaction-go | Go | 9101 | `transactions` | Transaction, Party, Milestone *(assumed, see §15)* | Today's deal slice, renamed. |
| compliance-node | Node.js | 9102 | `compliance` | Document, Review, Checklist, AuditEvent | Skeleton: health, migrations creating the owned tables, MinIO bucket check in readiness. |
| partner-python | Python FastAPI | 9103 | `partner` | PartnerTask, PartnerStatus | Skeleton on FastAPI: Thrift at `POST /thrift`, health routes, migrations for the owned tables. |
| commission-node | Node.js | 9104 | `commission` | CommissionPlan, Calculation, Payout | Skeleton as today, migrations for the owned tables. |
| backoffice-go | Go | 9105 | `backoffice` | Agent, License, Team, Office | Skeleton as today, migrations for the owned tables. |
| property-go | Go | 9106 | `property` | Property, Listing, Showing, Offer | New skeleton, migrations for the owned tables. |

Every service: Thrift over HTTP at `POST /thrift`, `GET /healthz` and `/readyz`, OpenTelemetry (§10), a non-root container, its own Postgres schema and login role. Tables for owned records are created now so the data model is reviewable; the logic that uses them is phase 2. Partner keeps FastAPI for the external REST callbacks partners will use in phase 2 ("External APIs: REST/HTTP").

## 5. Domain rename: deal → transaction

The doc says "transaction" throughout. Phase 1 renames it everywhere: IDL (`transaction.thrift`, `TransactionService`), Go packages, database schema (`transactions`), REST API (`/api/v3/transactions`, `/api/v3/transactions/:id/milestones/:milestoneId/complete`), web-server views, UI routes and labels ("Transactions", "New transaction"), Cypress specs. Behaviour is unchanged: six milestones at the same offsets, the same health rules, the same idempotency and dependency checks. Existing local data is dropped (`npm run stack:reset`).

## 6. Contracts

- IDL in `contracts/thrift/` (`common`, `transaction`, `compliance`, `property`, `partner`, `commission`, `backoffice`).
- Code generation stays in a pinned Thrift 0.25 container and writes `contracts/{go,python,node}`. Generated code stays committed.
- **CI fix:** the generator's `*-remote` sample scripts are deleted after generation. They caused the failed drift check on `main` (their executable bit is lost on Windows checkouts).
- `contracts/api` holds Zod schemas for every public REST request and response. The gateway validates with them (input validation); web-hydra uses the same schemas for forms and typed responses.

## 7. Gateway and security

**Users and roles.** Seven seeded demo users, one per doc role: `coordinator` (Transaction Coordinator), `compliance` (Compliance Broker), `finance` (Finance User), `office` (Office Manager), `broker` (Managing Broker), `agent` (Agent), `admin` (Administrator). Passwords stay hashed with scrypt.

**Tokens and sessions.**
- `POST /api/v3/auth/login` returns a 15-minute access JWT (HS256, as today) and an opaque refresh token.
- `POST /api/v3/auth/refresh` rotates the refresh token. Reusing an already-rotated token revokes the whole token family.
- `POST /api/v3/auth/logout` revokes the family.
- Refresh tokens are stored in Redis by SHA-256 hash, never in plain text.
- The web server keeps both tokens in a Redis-backed session (30-minute idle timeout, 8-hour absolute limit) and refreshes transparently. The browser only ever holds the `httpOnly` session cookie.

**Permission matrix.** `platform/security/permissions.json`, checked by the gateway on every route (routes require permissions, not roles). Phase 1 entries:

| Permission | coord. | compl. | finance | office | broker | agent | admin |
|---|---|---|---|---|---|---|---|
| `transaction:read` | all | all | all | all | all | own | all |
| `transaction:create` | ✓ | | | | | ✓ | |
| `milestone:complete` | ✓ | | | | | | |
| `system:health` | | | | ✓ | ✓ | | ✓ |

**Resource authorization.** "own" means the agent sees only transactions where one of the parties has the agent's email. The gateway passes the scope in `RequestContext`; transaction-go applies the filter in SQL. Phase 2 adds entries for the new features.

**Audit logging.** The gateway writes a structured `audit` log event for every mutating call and every auth event (login success or failure, refresh, reuse detected, logout): actor, role, action, resource, outcome, correlation ID, request ID, trace ID. The persisted audit trail (compliance-node's AuditEvent) is phase 2.

**Production guard.** With `APP_ENV=production`, the gateway and web server refuse to start with the dev-only values from `.env.example` (§11).

## 8. Web server (Koa)

As today (sessions, feature flags, the transaction view composition, `/bff/api` proxy, SPA hosting, JSON-only mutations), plus: Redis session store, transparent token refresh, the user's permissions in `/bff/session` so the UI can show or hide actions, and correlation IDs. It accepts an incoming `X-Correlation-Id` or creates one, and passes it on to the gateway.

## 9. Web app (web-hydra)

React 19 + Vite + TypeScript with the doc's libraries:

- **Tailwind CSS** replaces the hand-written CSS. The current palette (teal `#0F766E`, blue `#0369A1`), system fonts and accessibility behaviour carry over as Tailwind theme tokens.
- **Zustand** for session, permissions, flags and experiments.
- **React Hook Form + Zod** (schemas from `contracts/api`) for the new-transaction form, keeping the error summary and field-level messages.
- **TanStack Table** for the transactions list: sorting, URL-backed filters and paging.
- **Recharts** on a new **Dashboard** page ("Transaction Dashboard" in the doc): transactions by status, and milestones by health.
- **Unchanged:** sign-in, the transaction page with its milestone timeline, and the System page. Navigation is driven by permissions.

Unit tests stay on Vitest + Testing Library.

## 10. Observability

- **SDKs:** OpenTelemetry in all three languages, with auto-instrumentation for HTTP, Koa, FastAPI, pgx/pg/psycopg and Redis. They export OTLP to an **OpenTelemetry Collector**.
- **Traces:** collector → **Jaeger**. W3C `traceparent` propagates across web-server → gateway → services, so a transaction creation is one trace. The Jaeger dependency view covers "Service Dependency Mapping".
- **Metrics:** collector → **Prometheus**. HTTP server duration histograms give request rate, response time (p95), error rate and throughput. Runtime metrics (CPU, memory) give resource utilization.
- **Grafana:** provisioned with Prometheus and Jaeger data sources and one dashboard, "BrokerFlow services", showing those five signals per service.
- **Logs:** structured JSON on stdout with `service`, `correlation_id`, `request_id`, `trace_id` and `span_id` on every line.
- Datadog (`dd-trace`, the agent and its compose profile) is removed. The collector can forward to Datadog later if the company needs it.

## 11. Local startup (as the doc describes)

```bash
cp .env.example .env
podman compose up -d
npm install
npm run dev
```

- **`.env.example`** works as-is: it holds clearly marked **dev-only** values, so `cp` is enough. Those values are refused in production mode (§7). `npm run env:generate` (today's `make-env.mjs`) still creates a `.env` with random secrets for anyone who wants them. `.env` stays git-ignored.
- **`podman compose up -d`** starts all 16 containers:
  - Postgres, Redis, MinIO and a one-shot MinIO bucket setup
  - the collector, Jaeger, Prometheus and Grafana
  - the six services, the gateway and the web server
  
  Host ports bind to `127.0.0.1` and can be changed in `.env`: web 8080, gateway 8081, Grafana 3000, Jaeger 16686, Prometheus 9090, MinIO console 9001, Postgres 55432.
- **`npm run dev`** starts the Vite dev server for web-hydra at `127.0.0.1:5173` with hot reload, proxying `/bff` to the web server in the stack. It does not start a second copy of the backend.
- **Startup time:** measured from an empty image cache at the end of phase 1, against the doc's 15-minute target.

## 12. Testing

| Level | Where | Tools |
|---|---|---|
| Unit | In each package | Go test; **Jest** for all Node.js packages (gateway, web-server, compliance-node, commission-node, platform/security, platform/observability/node, contracts/api); Pytest; Vitest for web-hydra. |
| Database validation | In each service | **Testcontainers** (Postgres 16, Redis 7, MinIO) replaces the shared `TEST_DATABASE_URL` database. |
| API / service integration | `tests/integration` | Jest against the running stack: sign-in for each role, refresh rotation and reuse detection, every permission-matrix cell, agent "own" scope, idempotency, validation errors, and a check that one transaction creation shows up in Jaeger as a single trace across web-server, gateway and transaction-go. |
| Contract | `tests/contract` | (a) IDL compatibility against `origin/main`: no removed or renumbered fields, no type changes, no optional → required. It uses the Thrift compiler's JSON output. (b) Conformance: every IDL method of every running service answers (an "unknown method" error fails). |
| End-to-end | `tests/cypress` | Today's spec, renamed to transactions; role checks for finance and agent; the dashboard renders. |

## 13. Quality gates (CI)

| Gate (doc) | How it is enforced |
|---|---|
| Overall coverage ≥ 80% | Line coverage per package: Jest `coverageThreshold`, Vitest thresholds, the Go gate script, `pytest --cov-fail-under`. |
| Critical logic ≥ 90% | Per-path thresholds on: `services/transaction-go/internal/domain`, `platform/security`, `platform/gateway/src/auth`. Phase 2 adds commission calculations. |
| 0 critical security findings | Trivy filesystem scan (npm, Go, uv dependencies) and Trivy image scan of every built image, failing on CRITICAL; static analysis with gosec, ruff `S` (bandit) rules and `eslint-plugin-security`. |
| 0 failed contracts | Codegen drift check, IDL compatibility, conformance suite. |
| 0 lint violations | ESLint, `tsc`, `go vet` + gofmt, ruff. |

CI also:
- builds the images with **Buildah**;
- starts the stack with `podman compose`;
- runs `tests/integration`, `tests/contract` and Cypress;
- moves the GitHub Actions to their Node 24 versions, since the Node 20 ones are deprecated.

## 14. Architecture Decision Records

`docs/adr/ADR-001` to `ADR-008`, as named in the doc. Each records the decision, the alternatives and the consequences, drawn from this spec. ADR-007 (Kubernetes) records the phase 3 approach now; phase 3 implements it.

## 15. Assumptions and risks

- **Missing part of the doc.** Its middle section was cut off, so I assumed the following until it turns up:
  - The Transaction Service owns Transaction, Party and Milestone.
  - The infrastructure-as-code tool is Terraform, taken from the doc's repo structure.
  - CI/CD is GitHub Actions.
- **Jest with ESM.** `jose` 6 is ESM-only, so the Node packages run Jest 30 in native ESM mode with `ts-jest`. The first Node task proves this works; if it can't, I stop and report rather than quietly falling back to Vitest.
- **Testcontainers on Windows.** It needs the Podman machine's Docker-compatible socket, and may need Ryuk turned off. CI uses GitHub's Docker. Setup goes in the runbook.
- **Dev-only defaults in `.env.example`.** This trade-off makes the doc's `cp .env.example .env` work. The production guard limits the risk.
- **Kept from the screenshot SRS** (the doc doesn't mention them, and they're already built and tested): `/api/v3` versioning, feature flags, the timeline-layout experiment, and the service descriptors.

## 16. Not in phase 1

- The demo-flow features (properties, listings, offers, partner tasks, documents and e-sign, compliance review, commissions and payouts, agent onboarding, persisted audit trail): phase 2.
- p95 latency checks: phase 2.
- Kubernetes, Helm, ArgoCD, Terraform, TLS, encrypted secrets: phase 3.
- Kafka and the other "Future Enhancements": not planned.

## 17. Phase 1 is done when

1. From a fresh clone, the four commands in §11 bring up the 15 long-running containers as healthy and the bucket setup completes, and the cold start time has been measured and reported.
2. The transaction slice works in the UI and API, and each of the 7 roles gets exactly what the permission matrix allows.
3. Creating a transaction produces one trace in Jaeger, and Grafana shows the five metrics for every service.
4. Every gate in §13 passes in CI, including the integration, contract and Cypress runs.
5. ADR-001 to ADR-008 are in `docs/adr/`, and the README and runbook describe the new layout and commands.
