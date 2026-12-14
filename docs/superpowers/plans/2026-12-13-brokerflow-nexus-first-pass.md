> **Superseded** by [the phase 1 realignment plan](2026-12-13-brokerflow-nexus-phase-1-realign.md) (requirements doc realignment, 2026-12-13). Kept as history.

# BrokerFlow Nexus First Pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Note on detail level:** this pass is mostly scaffolding across 3 languages. Code is given in full where
> behaviour matters (IDL contract, deal domain rules, their tests). For configuration and bootstrap files the
> plan fixes exact paths, names, interfaces and verification commands; the files themselves are the source of
> truth once committed.

**Goal:** Polyglot monorepo (Go, Python, Node — no Java) for BrokerFlow Nexus with Thrift contracts, Podman
compose runtime, quality gates, and one working vertical slice: the deal milestone timeline.

**Architecture:** Browser → Koa BFF (sessions, flags, composition) → Koa APIv3 gateway (JWT, RBAC, JSON↔Thrift)
→ 5 domain services speaking Thrift binary over HTTP → one Postgres with a schema per service. pnpm + Turborepo
orchestrate every package; Go and Python packages expose their native commands through a `package.json`.

**Tech Stack:** Node 22, pnpm 10, Turborepo 2, TypeScript, Koa, React + Vite, Vitest; Go 1.27, pgx v5, goose;
Python 3.12, uv, Starlette + uvicorn, psycopg 3, yoyo-migrations, pytest, ruff; Apache Thrift 0.25.0;
PostgreSQL 16; Podman 5.8 + compose; Datadog tracing libraries; Cypress; GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-13-brokerflow-nexus-design.md`

## Global Constraints

- No Java anywhere (no JVM services, tools or build steps).
- Apache Thrift **0.25.0** for the compiler and for all three runtime libraries.
- Generated code lives only in `packages/contracts-{go,py,ts}` and is never edited by hand; CI fails on drift.
- Every package has `package.json` scripts `build`, `test`, `lint` (where meaningful) so `pnpm turbo run <task>` covers it.
- Ports: bff 8080, gateway 8081, deal-orchestrator 9101, compliance-documents 9102, partner-coordination 9103,
  commission-payout 9104, agent-office-ops 9105, Postgres 5432 (host 55432).
- DB schemas: `deal`, `compliance`, `partner`, `commission`, `agentops`; one login role per service owning its schema.
- Roles: `coordinator`, `compliance`, `finance`, `office_manager`.
- Secrets come from env (`JWT_SECRET`, `DEMO_USER_PASSWORD`, `*_DB_PASSWORD`, `DD_API_KEY`); only `.env.example` is committed.
- Coverage ≥ 70 % lines per package, generated code excluded.
- Tracing disabled unless `DD_TRACE_ENABLED=true`.
- Containers run as non-root and declare a health check.

---

### Task 1: Root workspace and tooling

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `go.work`, `pyproject.toml`, `tsconfig.base.json`,
  `eslint.config.js`, `.gitignore`, `.editorconfig`, `.npmrc`, `README.md`

**Interfaces:**
- Produces: root scripts `build`, `test`, `lint`, `typecheck`, `codegen`, `validate:descriptors`, `stack:up`,
  `stack:down`, `stack:logs`; workspace globs `apps/*`, `services/*`, `packages/*`, `e2e`.

- [ ] **Step 1:** Root `package.json` (`"private": true`, `"packageManager": "pnpm@10.x"`, `"type": "module"`), scripts
  delegate to `turbo run <task>`; dev deps `turbo`, `typescript`, `eslint`, `typescript-eslint`, `@eslint/js`.
- [ ] **Step 2:** `turbo.json` tasks: `build` (dependsOn `^build`, outputs `dist/**`, `bin/**`), `test`
  (dependsOn `^build`, outputs `coverage/**`), `lint`, `typecheck` (dependsOn `^build`).
- [ ] **Step 3:** `go.work` (go 1.27) listing every Go module; `pyproject.toml` virtual uv workspace listing every
  Python member, ruff config (line length 100, py312).
- [ ] **Step 4:** Run `pnpm install` → expected success with no packages yet. Commit `chore: root monorepo tooling`.

### Task 2: Thrift contracts and code generation

**Files:**
- Create: `idl/common.thrift`, `idl/deal.thrift`, `idl/compliance.thrift`, `idl/partner.thrift`,
  `idl/commission.thrift`, `idl/agentops.thrift`
- Create: `tools/thrift/Containerfile`, `tools/codegen.mjs`
- Create: `packages/contracts-go/{go.mod,package.json,gen/**}`, `packages/contracts-py/{pyproject.toml,package.json,src/brokerflow_contracts/**}`,
  `packages/contracts-ts/{package.json,index.js,index.d.ts,gen/**}`

**Interfaces:**
- Produces (Go): module `brokerflow/contracts`, packages `brokerflow/contracts/gen/common`, `.../gen/deal`, etc.
- Produces (Py): package `brokerflow_contracts.common`, `brokerflow_contracts.deal.DealService`, etc.
- Produces (TS): `@brokerflow/contracts` exporting `common`, `deal`, `DealService`, `ComplianceService`,
  `PartnerService`, `CommissionService`, `AgentOpsService` namespaces.

- [ ] **Step 1: Write `idl/common.thrift`**

```thrift
namespace go common
namespace py brokerflow_contracts.common

typedef string ISODate

struct RequestContext {
  1: required string requestId
  2: required string userId
  3: required string role
}

struct PageRequest {
  1: i32 page = 1
  2: i32 pageSize = 20
}

struct PageInfo {
  1: i32 page
  2: i32 pageSize
  3: i32 total
}

struct Money {
  1: i64 amountMinor
  2: string currency
}

struct FieldError {
  1: string field
  2: string message
}

exception NotFound {
  1: string message
}

exception ValidationError {
  1: string message
  2: list<FieldError> fields
}

exception Conflict {
  1: string message
}

enum HealthState {
  OK = 1
  DEGRADED = 2
  DOWN = 3
}

struct HealthStatus {
  1: string service
  2: string version
  3: HealthState state
  4: map<string, string> checks
}

service HealthService {
  HealthStatus health()
}
```

- [ ] **Step 2: Write `idl/deal.thrift`**

```thrift
include "common.thrift"

namespace go deal
namespace py brokerflow_contracts.deal

enum DealStatus { ACTIVE = 1, CLOSED = 2, CANCELLED = 3 }
enum PartyRole { BUYER = 1, SELLER = 2, BUYER_AGENT = 3, LISTING_AGENT = 4, LENDER = 5 }
enum MilestoneType {
  EARNEST_MONEY = 1, INSPECTION = 2, APPRAISAL = 3,
  FINANCING = 4, FINAL_WALKTHROUGH = 5, CLOSING = 6
}
enum MilestoneStatus { PENDING = 1, DONE = 2 }
enum MilestoneHealth { ON_TRACK = 1, AT_RISK = 2, OVERDUE = 3, COMPLETE = 4 }

struct Party {
  1: PartyRole role
  2: string name
  3: optional string email
  4: optional string organization
}

struct Milestone {
  1: string id
  2: MilestoneType type
  3: string title
  4: common.ISODate dueDate
  5: string ownerRole
  6: MilestoneStatus status
  7: MilestoneHealth health
  8: list<MilestoneType> dependsOn
  9: optional string evidence
  10: optional string completedAt
  11: optional string completedBy
}

struct DealSummary {
  1: i32 total
  2: i32 done
  3: i32 atRisk
  4: i32 overdue
}

struct Deal {
  1: string id
  2: string propertyAddress
  3: string office
  4: string coordinatorId
  5: common.ISODate acceptedDate
  6: common.ISODate closingDate
  7: DealStatus status
  8: list<Party> parties
  9: list<Milestone> milestones
  10: DealSummary summary
  11: string createdAt
}

struct CreateDealRequest {
  1: string propertyAddress
  2: string office
  3: common.ISODate acceptedDate
  4: common.ISODate closingDate
  5: list<Party> parties
}

struct DealFilter {
  1: optional DealStatus status
  2: optional string query
}

struct DealPage {
  1: list<Deal> items
  2: common.PageInfo page
}

struct CompleteMilestoneRequest {
  1: string dealId
  2: string milestoneId
  3: optional string evidence
}

service DealService extends common.HealthService {
  Deal createDeal(1: common.RequestContext ctx, 2: CreateDealRequest req)
    throws (1: common.ValidationError invalid, 2: common.Conflict conflict)
  Deal getDeal(1: common.RequestContext ctx, 2: string dealId)
    throws (1: common.NotFound notFound)
  DealPage listDeals(1: common.RequestContext ctx, 2: DealFilter filter, 3: common.PageRequest page)
  Deal completeMilestone(1: common.RequestContext ctx, 2: CompleteMilestoneRequest req)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict)
}
```

- [ ] **Step 3:** The other four IDL files each `include "common.thrift"`, declare `namespace go <x>` /
  `namespace py brokerflow_contracts.<x>`, list their owned records in a header comment, and declare
  `service <X>Service extends common.HealthService {}` (`ComplianceService`, `PartnerService`,
  `CommissionService`, `AgentOpsService`).
- [ ] **Step 4:** `tools/thrift/Containerfile`: Debian stage installs `g++ cmake bison flex make`, downloads
  `thrift-0.25.0.tar.gz` from `archive.apache.org`, builds only the compiler
  (`-DBUILD_COMPILER=ON -DBUILD_LIBRARIES=OFF -DBUILD_TESTING=OFF -DBUILD_TUTORIALS=OFF`); final slim stage
  copies `/usr/local/bin/thrift`, `ENTRYPOINT ["thrift"]`. Image tag `brokerflow/thrift:0.25.0`.
- [ ] **Step 5:** `tools/codegen.mjs`: picks `podman` (else `docker`), builds the image if missing, wipes the three
  `gen` folders, then for every `idl/*.thrift` runs, with the repo mounted at `/work`:
  `thrift --gen go:package_prefix=brokerflow/contracts/gen/,skip_remote -out packages/contracts-go/gen`,
  `thrift --gen py -out packages/contracts-py/src`, `thrift --gen js:node,es6,ts -out packages/contracts-ts/gen`.
  Finally writes a `DO NOT EDIT` README into each `gen` folder.
- [ ] **Step 6:** Package manifests: Go `require github.com/apache/thrift v0.25.0`; Python `thrift==0.25.0`;
  TS `thrift@0.25.0` with `index.js` re-exporting generated modules and `index.d.ts` for their types.
- [ ] **Step 7:** Run `pnpm codegen`, then verify:
  `cd packages/contracts-go && go build ./...` → no output;
  `uv run python -c "from brokerflow_contracts.deal import DealService"` → no error;
  `node -e "import('@brokerflow/contracts').then(m=>console.log(Object.keys(m)))"` from a workspace package → lists namespaces.
- [ ] **Step 8:** Commit `feat(contracts): thrift IDL and generated clients`.

### Task 3: Platform libraries (one per language)

**Files:**
- Create: `packages/platform-go/{go.mod,package.json,config.go,server.go,health.go,db.go,log.go,trace.go,server_test.go}`
- Create: `packages/platform-py/{pyproject.toml,package.json,src/brokerflow_platform/{__init__,app,config,db,log,trace}.py,tests/test_app.py}`
- Create: `packages/platform-ts/{package.json,tsconfig.json,src/{index,thrift-koa,health,db,log,config}.ts,src/thrift-koa.test.ts}`

**Interfaces (Produces):**
- Go: `platform.Run(opts platform.Options) error` where `Options{Name, Version string; Port int; Processor thrift.TProcessor; Ready func(ctx) error; }`;
  `platform.OpenDB(ctx, url string) (*pgxpool.Pool, error)`; `platform.Migrate(url string, fs embed.FS) error`;
  `platform.NewLogger(service string) *slog.Logger`; `platform.StartTracing(service, version string) func()`.
- Python: `create_app(name: str, version: str, processor, ready: Callable[[], None]) -> Starlette`;
  `migrate(database_url: str, migrations_dir: Path) -> None`; `configure_logging(service: str) -> None`.
- TS: `thriftMiddleware(processor: unknown): Koa.Middleware` (mounted at `POST /thrift`),
  `healthRoutes(router, ready: () => Promise<void>)`, `createLogger(service)`, `migrate(databaseUrl, dir, schema)`,
  `createThriftClient<T>(Service, url, timeoutMs): T`.

- [ ] **Step 1:** In each language write a round-trip test: start the server on a free port with a processor for
  `common.HealthService` whose handler returns `HealthStatus{service:"probe", state: OK}`, call it with that
  language's generated client over HTTP, assert `service == "probe"`; also assert `GET /healthz` → 200 and
  `GET /readyz` → 503 when `ready` throws, 200 otherwise.
- [ ] **Step 2:** Run each test → FAIL (missing implementation).
- [ ] **Step 3:** Implement: Go uses `thrift.NewThriftHandlerFunc` with `TBinaryProtocolFactoryConf`; Python reads the
  body into `TMemoryBuffer` and runs `processor.process` in a thread pool; TS reads the raw body into a
  `TBufferedTransport` receiver and resolves when the output transport flushes. JSON logging, request id
  header `X-Request-Id`, Datadog init guarded by `DD_TRACE_ENABLED`.
- [ ] **Step 4:** Run `pnpm turbo run test --filter=./packages/platform-*` → PASS.
- [ ] **Step 5:** Commit `feat(platform): service bootstrap libraries for go, python, node`.

### Task 4: Deal domain rules (Go, TDD)

**Files:**
- Create: `services/deal-orchestrator/internal/domain/{template.go,health.go,transition.go}`
- Test: `services/deal-orchestrator/internal/domain/{template_test.go,health_test.go,transition_test.go}`

**Interfaces (Produces):**
- `domain.BuildMilestones(accepted, closing time.Time) []domain.MilestoneSpec`
- `domain.ValidateNewDeal(in domain.NewDeal) []domain.FieldError`
- `domain.Health(m domain.Milestone, all []domain.Milestone, today time.Time) domain.HealthValue`
- `domain.CanComplete(target domain.Milestone, all []domain.Milestone) error` (returns `domain.ErrDependenciesOpen`)
- `domain.Summarize(all []domain.Milestone, today time.Time) domain.Summary`

- [ ] **Step 1: Failing tests** (excerpt — full files committed):

```go
func TestBuildMilestones_StandardTemplate(t *testing.T) {
	a := date("2027-01-04"); c := date("2027-02-15")
	got := BuildMilestones(a, c)
	want := []struct{ typ MilestoneType; due string; deps []MilestoneType }{
		{EarnestMoney, "2027-01-07", nil},
		{Inspection, "2027-01-14", nil},
		{Appraisal, "2027-01-25", nil},
		{Financing, "2027-02-05", []MilestoneType{Appraisal}},
		{FinalWalkthrough, "2027-02-14", []MilestoneType{Inspection}},
		{Closing, "2027-02-15", []MilestoneType{EarnestMoney, Inspection, Appraisal, Financing, FinalWalkthrough}},
	}
	// assert types, due dates (YYYY-MM-DD) and dependencies in order
}

func TestBuildMilestones_ClampsToWindow(t *testing.T) {
	// 14-day deal: appraisal A+21 would pass closing -> clamped to closing date
}

func TestValidateNewDeal(t *testing.T) {
	// closing < accepted+14 -> field "closingDate"; empty address -> "propertyAddress";
	// empty office -> "office"; no buyer -> "parties"; no seller -> "parties"
}

func TestHealth(t *testing.T) {
	// DONE -> Complete; due yesterday -> Overdue; due today+2 -> AtRisk; due today+3 -> OnTrack;
	// dependency overdue -> AtRisk even when own due date far away
}

func TestCanComplete(t *testing.T) {
	// Financing with Appraisal PENDING -> ErrDependenciesOpen; with Appraisal DONE -> nil
}
```

- [ ] **Step 2:** `cd services/deal-orchestrator && go test ./internal/domain/...` → FAIL (undefined symbols).
- [ ] **Step 3:** Implement the rules exactly as spec §13 (due offsets +3, +10, +21, C−10, C−1, C; clamp to [A, C];
  closing ≥ A+14; at-risk window 2 days; dependency-overdue ⇒ at-risk).
- [ ] **Step 4:** Re-run → PASS.
- [ ] **Step 5:** Commit `feat(deal): milestone template, health and transition rules`.

### Task 5: Deal Orchestrator service

**Files:**
- Create: `services/deal-orchestrator/{go.mod,package.json,Containerfile,service.yaml}`
- Create: `services/deal-orchestrator/cmd/deal-orchestrator/main.go`
- Create: `services/deal-orchestrator/internal/store/{store.go,postgres.go,memory.go}`, `migrations/00001_init.sql`
- Create: `services/deal-orchestrator/internal/handler/{handler.go,mapping.go}`
- Test: `internal/store/postgres_test.go` (skips without `TEST_DATABASE_URL`), `internal/handler/handler_test.go`
  (memory store + generated client over HTTP)

**Interfaces:**
- Consumes: Task 3 Go platform API, Task 4 domain API, generated `deal.DealService`.
- Produces: `store.Store` interface — `CreateDeal(ctx, d domain.Deal, requestID string) (domain.Deal, error)`,
  `GetDeal(ctx, id string)`, `ListDeals(ctx, filter, page, size)`, `CompleteMilestone(ctx, dealID, milestoneID, by, evidence string)`.

- [ ] **Step 1:** Handler tests: create → 6 milestones and `ACTIVE`; same `requestId` twice → same deal id;
  invalid input → `ValidationError` with fields; unknown id → `NotFound`; completing Financing before Appraisal
  → `Conflict`; completing all milestones in order → deal `CLOSED`; list filter by status and query.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement memory store, handler, mapping. **Step 4:** Run → PASS.
- [ ] **Step 5:** Migration `00001_init.sql` creates `deals` (with unique `request_id`), `parties`, `milestones`;
  Postgres store implements the same interface inside transactions; integration test runs the handler suite
  against it when `TEST_DATABASE_URL` is set.
- [ ] **Step 6:** `main.go` reads `PORT` (9101), `DATABASE_URL`, runs migrations, starts `platform.Run`.
- [ ] **Step 7:** Containerfile (golang build stage → distroless/static nonroot, `HEALTHCHECK` via `-healthcheck` flag),
  `service.yaml` per spec §11. Run `pnpm turbo run test --filter=deal-orchestrator` → PASS, coverage ≥ 70 %.
- [ ] **Step 8:** Commit `feat(deal): deal orchestrator service with postgres store`.

### Task 6: The other four services (health + first migration)

**Files (per service):** `package.json`, `service.yaml`, `Containerfile`, `migrations/0001_init.sql`, entrypoint,
handler, round-trip test.
- `services/agent-office-ops` (Go): table `agents(id, full_name, email, office, license_number, license_state, license_expires_on, status, created_at)`.
- `services/compliance-documents` (Python): table `documents(id, deal_id, type, version, signer, review_status, checksum, storage_ref, created_at)`.
- `services/partner-coordination` (Python): table `partner_tasks(id, deal_id, partner, kind, status, sla_due_at, attempts, idempotency_key unique, created_at)`.
- `services/commission-payout` (Node): table `commission_plans(id, name, split_pct, cap_minor, currency, effective_from, effective_to, created_at)`.

- [ ] **Step 1:** Per service, a round-trip test calling `health()` through its generated client → `state == OK`,
  `service == <name>`. **Step 2:** Run → FAIL. **Step 3:** Implement handler + entrypoint using the platform
  library; `ready` checks the DB with `SELECT 1`. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(services): agent ops, compliance, partner and commission skeletons`.

### Task 7: APIv3 gateway

**Files:**
- Create: `apps/gateway/{package.json,tsconfig.json,Containerfile,service.yaml}`
- Create: `apps/gateway/src/{main,app,config}.ts`, `src/auth/{users,jwt,routes}.ts`, `src/middleware/{request-id,auth,errors,experiments}.ts`,
  `src/clients.ts`, `src/routes/{deals,system}.ts`, `src/mappers/deal.ts`
- Test: `apps/gateway/src/**/*.test.ts` (supertest against `createApp(deps)` with fake clients)

**Interfaces:**
- Produces: `createApp(deps: { config: GatewayConfig; clients: ServiceClients }): Koa`; JSON shapes:
  `DealDto` (camelCase, enums as lowercase strings e.g. `"active"`, `"at_risk"`), `DealPageDto {items, page}`,
  `SystemHealthDto {services: {name, state, version}[]}`; error body `{error: {code, message, fields?}, requestId}`.

- [ ] **Step 1:** Tests: login ok/wrong password (401); missing token → 401; finance user `POST /api/v3/deals` → 403;
  coordinator create maps body → Thrift request and returns 201 `DealDto`; `NotFound` → 404, `ValidationError` → 400
  with fields, `Conflict` → 409, client timeout → 503; `X-Request-Id` echoed; `Idempotency-Key` forwarded;
  `X-Experiments` header present; system health lists 5 services and marks a failing one `down`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS, coverage ≥ 70 %.
- [ ] **Step 5:** Commit `feat(gateway): apiv3 gateway with auth, rbac and deal routes`.

### Task 8: Web BFF

**Files:**
- Create: `apps/bff/{package.json,tsconfig.json,flags.json,Containerfile,service.yaml}`
- Create: `apps/bff/src/{main,app,config,session,gateway-client,flags}.ts`, `src/routes/{auth,api,views}.ts`
- Test: `apps/bff/src/**/*.test.ts` (fake gateway via an in-process Koa server)

**Interfaces:**
- Produces: `POST /bff/login {username,password}` → `{user}` + cookie; `POST /bff/logout`; `GET /bff/session`;
  `GET /bff/flags`; `ALL /bff/api/*` → gateway `/api/v3/*` with `Authorization: Bearer`; `GET /bff/views/deal/:id`
  → `{deal, flags}`; static files from `WEB_DIST` with SPA fallback to `index.html`.

- [ ] **Step 1:** Tests: login stores token server-side (cookie has no JWT); `/bff/api/deals` without session → 401;
  with session forwards bearer token and request id; logout destroys session; flags merge env override
  `FLAGS_JSON`; SPA fallback serves index for `/deals/123`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5:** Commit `feat(bff): koa bff with sessions, flags and composition`.

### Task 9: React web app

**Files:**
- Create: `apps/web/{package.json,tsconfig.json,vite.config.ts,index.html}`
- Create: `apps/web/src/{main.tsx,App.tsx,api.ts,session.tsx,styles.css}`,
  `src/pages/{LoginPage,DealsPage,NewDealPage,DealPage,SystemPage}.tsx`, `src/components/{Timeline,HealthBadge,Layout}.tsx`
- Test: `apps/web/src/**/*.test.tsx` (Vitest + Testing Library + jsdom)

- [ ] **Step 1:** Tests: `HealthBadge` renders label per health; `Timeline` shows 6 rows with due dates and disables
  "Mark done" when dependencies are open; `NewDealPage` shows field errors returned by the API; nav hides
  "New deal" for non-coordinators.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (dev server proxies `/bff` to `localhost:8080`). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(web): deal timeline ui`.

### Task 10: Podman compose stack

**Files:**
- Create: `deploy/podman/compose.yaml`, `deploy/podman/postgres/init.sh`, `deploy/podman/.env.example`, `docs/runbook.md`

- [ ] **Step 1:** `init.sh` creates per-service role + schema from `*_DB_PASSWORD` env, revokes `PUBLIC` on
  database and schemas.
- [ ] **Step 2:** `compose.yaml`: postgres (healthcheck `pg_isready`), 5 services (`depends_on: postgres: condition: service_healthy`),
  gateway, bff (ports 8080, 8081, 55432), `datadog-agent` under profile `datadog`. Build contexts at repo root
  with `-f` per Containerfile.
- [ ] **Step 3:** Verify: `pnpm stack:up` → all containers healthy (`podman ps`); `curl localhost:8081/api/v3/...` login →
  token; create a deal through `localhost:8080/bff/api/deals` with a session → 201 with 6 milestones;
  `/bff/api/system/health` → 5 services `ok`.
- [ ] **Step 4:** Commit `feat(deploy): podman compose stack`.

### Task 11: Descriptors and quality gates

**Files:**
- Create: `deploy/platform/service-descriptor.schema.json`, `tools/validate-descriptors.mjs`, `tools/go-coverage-gate.mjs`
- Modify: Go/Python/Node package scripts to enforce 70 % coverage

- [ ] **Step 1:** Validator test: a descriptor missing `spec.port` fails; all committed descriptors pass.
- [ ] **Step 2:** Implement with `ajv` + `yaml`; Go gate parses `go tool cover -func` total; pytest uses
  `--cov-fail-under=70`; vitest `coverage.thresholds.lines = 70`.
- [ ] **Step 3:** `pnpm validate:descriptors && pnpm test` → PASS. Commit `chore: descriptor schema and coverage gates`.

### Task 12: End-to-end, CI and docs

**Files:**
- Create: `e2e/{package.json,cypress.config.ts,cypress/e2e/deal-timeline.cy.ts}`, `.github/workflows/ci.yml`,
  `docs/srs-changes.md`; Modify: `README.md`

- [ ] **Step 1:** Cypress spec: log in as the coordinator → create a deal → detail shows 6 milestones → mark
  "Earnest money deposit" done → badge shows Complete; log in as finance → no "New deal" button.
- [ ] **Step 2:** Run against the running stack: `pnpm --filter e2e run e2e` → PASS.
- [ ] **Step 3:** CI workflow jobs: `checks` (install, codegen drift, lint, descriptors, tests with a Postgres service
  container) and `e2e` (podman compose up, wait for health, Cypress, upload screenshots on failure).
- [ ] **Step 4:** README: prerequisites, quick start, repo map, commands; `docs/srs-changes.md` with the SRS wording.
- [ ] **Step 5:** Commit `chore: e2e, ci and docs`.

---

## Self-review

- Spec §2 → Task 12 (srs-changes); §3–§5 → Tasks 1, 3, 7–9; §6 → Task 2; §7 → Tasks 3, 7; §8 → Tasks 7, 8;
  §9 → Tasks 5, 6, 10; §10 → Task 3 (+ compose profile, Task 10); §11 → Tasks 5–8, 11; §12 → Task 10;
  §13 → Tasks 4, 5, 7, 8, 9; §14 → Tasks 11, 12.
- Names are consistent: `DealService`, `RequestContext`, `MilestoneHealth` values `ON_TRACK/AT_RISK/OVERDUE/COMPLETE`,
  DTO enum strings lowercase snake case.
