# BrokerFlow Nexus Phase 1 (Realign to the Doc) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Detail level:** most of phase 1 is moving, renaming and re-wiring code that already works. Code is
> given in full where behaviour matters: contract changes, the permission matrix, refresh-token rotation,
> resource scoping, IDL compatibility rules, coverage gates and the observability wiring. For bootstrap
> and configuration files the plan fixes exact paths, names, interfaces and verification commands; the
> committed files are the source of truth after that.

**Goal:** Bring the repository in line with `docs/requirements/brokerflow-nexus.md`: the doc's layout and service languages, npm workspaces, Redis, MinIO, OpenTelemetry with Jaeger, Prometheus and Grafana, 7 roles with a permission matrix and refresh tokens, and every doc quality gate in CI. The existing transaction slice must work end to end throughout.

**Architecture:** Browser → `apps/web-server` (Koa; Redis sessions, token refresh) → `platform/gateway` (Node; JWT and refresh tokens, permission matrix, Zod validation, JSON↔Thrift) → 6 domain services speaking Thrift over HTTP → one Postgres with a schema per service, plus Redis and MinIO. Every process exports OTLP to an OpenTelemetry Collector, which feeds Jaeger and Prometheus; Grafana reads both. npm workspaces + Turborepo drive Node, Go and Python packages.

**Tech Stack:**
- **Node.js and frontend:** Node 22, npm 10 workspaces, Turborepo 2, TypeScript ~6.0, Koa 3, Jest 30 + ts-jest (native ESM), ioredis, Zod, React 19 + Vite, Tailwind CSS 4, Zustand, React Hook Form, TanStack Table, Recharts, Vitest.
- **Go:** Go 1.27, pgx v5, goose.
- **Python:** Python 3.12, uv, FastAPI + uvicorn, psycopg 3, yoyo-migrations, pytest, ruff.
- **Contracts:** Apache Thrift 0.25.0.
- **Data:** PostgreSQL 16, Redis 7, MinIO.
- **Observability:** OpenTelemetry SDKs, OpenTelemetry Collector, Jaeger v2, Prometheus, Grafana.
- **Testing:** Testcontainers (Go, Node, Python), Cypress 16.
- **Platform and CI:** Podman 5.8 + compose, Buildah, Trivy, gosec, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-13-brokerflow-nexus-realignment-design.md` (read it with `docs/requirements/brokerflow-nexus.md`).

## Global Constraints

**Scope and sources**
- The requirements doc wins; where it is silent, the realignment spec decides. No Java anywhere.
- Work on branch `feat/realign-to-doc`. Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Layout and contracts**
- Layout as in spec §3.
- npm package names:
  - apps: `@brokerflow/web-hydra`, `@brokerflow/web-server`
  - platform: `@brokerflow/gateway`, `@brokerflow/security`, `@brokerflow/observability` (Node kit), `@brokerflow/observability-go`, `@brokerflow/observability-python`
  - services: `@brokerflow/transaction-go`, `@brokerflow/compliance-node`, `@brokerflow/property-go`, `@brokerflow/partner-python`, `@brokerflow/commission-node`, `@brokerflow/backoffice-go`
  - contracts: `@brokerflow/contracts` (Node generated), `@brokerflow/contracts-go`, `@brokerflow/contracts-python`, `@brokerflow/api-contracts` (Zod)
  - tests: `@brokerflow/tests-integration`, `@brokerflow/tests-contract`, `@brokerflow/tests-cypress`
- Go modules: `brokerflow/contracts` (in `contracts/go`), `brokerflow/platform/observability` (package `observability`, in `platform/observability/go`), `brokerflow/transaction-go`, `brokerflow/property-go`, `brokerflow/backoffice-go`.
- Python distributions: `brokerflow-contracts` (import `brokerflow_contracts`), `brokerflow-observability` (import `brokerflow_observability`), `partner-python` (import `partner_service`).
- Thrift **0.25.0** compiler and runtimes. Generated code lives only in `contracts/{go,python,node}`, is never edited by hand, and has no `*-remote` scripts. CI fails on drift.

**Ports, data and identities**
- Ports:
  - services: transaction-go 9101, compliance-node 9102, partner-python 9103, commission-node 9104, backoffice-go 9105, property-go 9106
  - edge: gateway 8081, web-server 8080
  - infrastructure: otel-collector 4318, Jaeger UI 16686, Prometheus 9090, Grafana 3000, MinIO 9000 (API) / 9001 (console), Redis 6379, Postgres 5432
- Host ports bind to `127.0.0.1` only, and each has a `*_PORT` variable in `.env`.
- Postgres schemas and login roles: `transactions`, `compliance`, `property`, `partner`, `commission`, `backoffice`.
- App roles (role id → demo username):

  | Role id | Username |
  |---|---|
  | `coordinator` | coordinator |
  | `compliance` | compliance |
  | `finance` | finance |
  | `office_manager` | office |
  | `managing_broker` | broker |
  | `agent` | agent |
  | `admin` | admin |

  Demo emails are `<username>@brokerflow.example`.

**Secrets and containers**
- Secrets come from the environment only. `.env.example` holds dev-only values, every one starting with `dev-only-`. With `APP_ENV=production`, the gateway and web-server refuse to start if any secret starts with `dev-only-`.
- Never print secret values in logs or chat.
- Containers run as non-root, and compose declares a healthcheck for every long-running container.

**Testing and gates**
- Unit test frameworks: Go → `go test`; Node.js → Jest; Python → pytest; React → Vitest.
- Coverage is lines, per package, with generated code excluded:
  - ≥ 80% for every package;
  - ≥ 90% for `services/transaction-go/internal/domain`, `platform/security/src` and `platform/gateway/src/auth`.

**Telemetry**
- Telemetry is OpenTelemetry only. It starts only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.
- `OTEL_SEMCONV_STABILITY_OPT_IN=http` is set everywhere, so HTTP metrics share the name `http.server.request.duration`.

**Done-check after every task:** `npm run lint` and `npm test` pass for the packages the task touched, then commit.

---

### Task 1: Doc layout, npm workspaces, codegen fix

Pure restructuring with no behaviour change. Everything still says "deal" until Task 2.

**Files:**
- Move with `git mv`, keeping history:
  - `apps/web` → `apps/web-hydra`
  - `apps/bff` → `apps/web-server`
  - `apps/gateway` → `platform/gateway`
  - `services/deal-orchestrator` → `services/transaction-go`
  - `services/compliance-documents` → `services/compliance-python-legacy` (deleted in Task 10)
  - `services/partner-coordination` → `services/partner-python`
  - `services/commission-payout` → `services/commission-node`
  - `services/agent-office-ops` → `services/backoffice-go`
  - `idl` → `contracts/thrift`
  - `packages/contracts-go` → `contracts/go`
  - `packages/contracts-py` → `contracts/python`
  - `packages/contracts-ts` → `contracts/node`
  - `packages/platform-go` → `platform/observability/go`
  - `packages/platform-py` → `platform/observability/python`
  - `packages/platform-ts` → `platform/observability/node`
  - `e2e` → `tests/cypress`
  - `deploy/platform` → `deploy/descriptors`
- Delete: `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.npmrc`.
- Create: `package-lock.json` (generated by `npm install`).
- Modify:
  - root `package.json`: remove `packageManager`; add `workspaces`.
  - `go.work`, root `pyproject.toml` (uv members, ruff `known-first-party`, `extend-exclude`).
  - `tools/codegen.mjs`.
  - Every `package.json` `name` and every cross-package dependency (`workspace:*` → `*`).
  - Go module paths and imports (`brokerflow/platform` → `brokerflow/platform/observability`; package `platform` → `observability`); `go.mod` `replace` lines.
  - Python package rename `brokerflow_platform` → `brokerflow_observability`.
  - Every `Containerfile`, `deploy/podman/compose.yaml` (build paths and service names: compose service names become the folder names).
  - Gateway `ServiceName` and default URLs; the `service.yaml` `name` fields.
  - `tools/validate-descriptors.mjs` (it now searches `services/*`, `apps/*` and `platform/gateway`).
  - `.github/workflows/ci.yml` paths; `eslint.config.js` ignores; `tsconfig` references.

**Interfaces:**
- Produces:
  - root workspaces `["apps/*", "services/*", "platform/gateway", "platform/security", "platform/observability/*", "contracts/go", "contracts/python", "contracts/node", "contracts/api", "tests/*"]`.
    - `contracts/*` is spelled out because `contracts/thrift` has no `package.json`.
    - `platform/security` and `contracts/api` are created later; until then they simply match nothing.
    - Go and Python packages keep a `package.json` so Turborepo runs them, including `services/compliance-python-legacy` until Task 10 deletes it.
  - `npm run codegen` writes `contracts/go/gen`, `contracts/python/src/brokerflow_contracts` and `contracts/node/gen` from `contracts/thrift/*.thrift`.

- [ ] **Step 1: Move folders and rename packages.** Do the `git mv`s above, then update names, imports and paths. Run `git grep -nE "packages/|apps/(web|bff|gateway)\b|deal-orchestrator|agent-office-ops|compliance-documents|partner-coordination|commission-payout|brokerflow_platform|@brokerflow/platform\b|pnpm"`: only history docs (old spec, old plan) may still match.

- [ ] **Step 2: Fix codegen paths and drop the `*-remote` scripts.** In `tools/codegen.mjs`:

```js
const targets = {
  go: { dir: "contracts/go/gen", gen: "go:package_prefix=brokerflow/contracts/gen/,skip_remote" },
  py: { dir: "contracts/python/src", clean: "contracts/python/src/brokerflow_contracts", gen: "py" },
  ts: { dir: "contracts/node/gen", gen: "js:node,es6,ts" },
};
const IDL_DIR = "contracts/thrift";
// ...after the generator ran:
for (const file of globSync("contracts/python/src/brokerflow_contracts/**/*-remote", { cwd: root })) {
  rmSync(join(root, file)); // sample CLI scripts; their exec bit breaks the drift check on Windows checkouts
}
```

`globSync` comes from `node:fs` (Node 22). The README text says ``contracts/thrift/*.thrift`` and `npm run codegen`.

- [ ] **Step 3: Switch to npm workspaces.**
  - Install with `npm install` (this creates `package-lock.json`).
  - Root scripts keep their names, but `pnpm` becomes `npm run`/`npx`.
  - Turborepo stays; `turbo.json` is unchanged apart from env.
  - Node Containerfiles switch to `turbo prune`:

```Dockerfile
FROM docker.io/library/node:22-bookworm-slim AS prune
WORKDIR /repo
COPY . .
RUN npx --yes turbo@2.11.14 prune @brokerflow/gateway --docker

FROM docker.io/library/node:22-bookworm-slim AS build
WORKDIR /repo
COPY --from=prune /repo/out/json/ .
RUN --mount=type=cache,target=/root/.npm npm ci
COPY --from=prune /repo/out/full/ .
RUN npx turbo run build --filter=@brokerflow/gateway... && npm prune --omit=dev

FROM docker.io/library/node:22-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /repo .
ENV NODE_ENV=production PORT=8081
USER node
EXPOSE 8081
CMD ["node", "platform/gateway/dist/main.js"]
```

The same pattern applies to web-server (it also builds `@brokerflow/web-hydra` and copies `apps/web-hydra/dist` to `/app/public`) and commission-node. Go and Python Containerfiles only change their `COPY` paths.

- [ ] **Step 4: Verify.**
  - `npm install && npm run codegen && git status --porcelain contracts/` → the only changes are deleted `*-remote` files and README path text.
  - `npm run lint && npm test && npm run build` → all green with the existing tests, after starting the test DB:

    ```
    podman run -d --name brokerflow-test-db -e POSTGRES_PASSWORD=test -p 55433:5432 postgres:16-alpine
    ```

    and setting `TEST_DATABASE_URL`. That variable goes away in Task 4.
  - `npm run validate:descriptors` → 7 valid.
  - `podman compose -f deploy/podman/compose.yaml --env-file deploy/podman/.env build` → every image builds.

- [ ] **Step 5: Commit** `refactor: adopt the doc's repository layout and npm workspaces`.

---

### Task 2: Domain renames: deal → transaction, agentops → backoffice

Renames only. The API, data and UI behave exactly as before under the new names.

**Files:**
- `contracts/thrift/deal.thrift` → `contracts/thrift/transaction.thrift`; `agentops.thrift` → `backoffice.thrift`; then run codegen.
- `services/transaction-go/**`: Go identifiers `Deal*` → `Transaction*`, `deal` package imports → `transaction`; migration `00001_init.sql` uses schema-relative names (tables `transactions`, `parties`, `milestones`).
- `services/backoffice-go/**`: `AgentOps*` → `Backoffice*`.
- `platform/gateway/src/**`: routes, mappers, clients, tests.
- `apps/web-server/src/**`: views and tests.
- `apps/web-hydra/src/**`: routes, labels, tests.
- `tests/cypress/**`.
- `deploy/podman/postgres/init.sh`: create schemas `transactions` and `backoffice` instead of `deal` and `agentops`.
- `deploy/podman/compose.yaml` and `.env.example`: `TRANSACTIONS_DB_PASSWORD`, `BACKOFFICE_DB_PASSWORD`.

**Interfaces:**
- IDL:
  - `namespace go transaction`, `namespace py brokerflow_contracts.transaction`.
  - Enum `TransactionStatus`; structs `Transaction`, `TransactionSummary`, `CreateTransactionRequest`, `TransactionFilter`, `TransactionPage`, `CompleteMilestoneRequest { 1: string transactionId, 2: string milestoneId, 3: optional string evidence }`.
  - `service TransactionService extends common.HealthService { createTransaction, getTransaction, listTransactions, completeMilestone }` keeps the same arguments and exceptions. `service BackofficeService extends common.HealthService {}`.
- REST:
  - `GET|POST /api/v3/transactions`
  - `GET /api/v3/transactions/:id`
  - `POST /api/v3/transactions/:id/milestones/:milestoneId/complete`
  - Response key `transactionId` replaces `dealId`.
- Web-server: `/bff/views/transaction/:id`.
- UI routes: `/transactions`, `/transactions/new`, `/transactions/:id`. Labels: "Transactions", "New transaction", "Only transaction coordinators can open new transactions."

- [ ] **Step 1:** Rename the IDL and run `npm run codegen`.
- [ ] **Step 2:** Rename through the Go service. Run `go test ./...` from `services/transaction-go`: the domain tests pass unchanged apart from names.
- [ ] **Step 3:** Rename through the gateway, web-server, web-hydra and Cypress. Run `git grep -niE "\bdeals?\b|agentops|agent-ops"` outside history docs: no matches except English prose that is really about deals.
- [ ] **Step 4:** `npm run lint && npm test` → green.
- [ ] **Step 5: Commit** `refactor: rename deal to transaction and agent ops to back office`.

---

### Task 3: `platform/security` with Jest (proves Jest in native ESM)

**Files:**
- Create in `platform/security/`:
  - config: `package.json`, `tsconfig.json`, `tsconfig.build.json`, `jest.config.js`
  - data: `permissions.json`
  - source: `src/index.ts`, `src/permissions.ts`, `src/passwords.ts`, `src/access-tokens.ts`, `src/refresh-tokens.ts`, `src/refresh-store.ts`, `src/dev-secrets.ts`
  - tests: `src/*.test.ts`

**Interfaces:**
- Produces, all exported from `@brokerflow/security`:
  - `ROLES`, `Role`, `Permission`, `Scope = "all" | "own"`
  - `scopeFor(role, permission): Scope | undefined`, `permissionsFor(role): Record<Permission, Scope>`
  - `hashPassword(pw): string`, `verifyPassword(pw, stored): boolean` (scrypt, `scrypt$N$r$p$salt$hash`)
  - `AccessTokens { sign(user): Promise<string>; verify(token): Promise<TokenUser> }`, with a 900 s TTL
  - `RefreshTokens { issue(userId): Promise<string>; rotate(token): Promise<{ userId: string; token: string }>; revoke(token): Promise<void> }`
  - `RefreshStore` interface, `MemoryRefreshStore`, `RedisRefreshStore(redis: Redis)`
  - errors `InvalidRefreshToken`, `RefreshTokenReuse`
  - `assertNoDevSecrets(env: NodeJS.ProcessEnv, keys: string[]): void`

- [ ] **Step 1: Configure Jest for native ESM.**

`platform/security/jest.config.js`:

```js
/** @type {import('jest').Config} */
export default {
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  transform: { "^.+\\.ts$": ["ts-jest", { useESM: true, tsconfig: "tsconfig.json" }] },
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  collectCoverageFrom: ["src/**/*.ts", "!src/**/*.test.ts", "!src/index.ts"],
  coverageThreshold: { global: { lines: 90 } },
};
```

`package.json` script: `"test": "cross-env NODE_OPTIONS=--experimental-vm-modules jest --coverage"`. `cross-env` is a root devDependency, because a bare `NODE_OPTIONS=…` prefix fails in Windows `cmd`. npm puts the root `node_modules/.bin` on `PATH` for workspace scripts, so `jest` resolves from every package. Every Node package uses this same script.

- [ ] **Step 2: Write the failing permission tests** (`src/permissions.test.ts`):

```ts
import { permissionsFor, scopeFor } from "./permissions.js";

test("agents read only their own transactions", () => {
  expect(scopeFor("agent", "transaction:read")).toBe("own");
  expect(scopeFor("finance", "transaction:read")).toBe("all");
});
test("only coordinators complete milestones", () => {
  expect(scopeFor("coordinator", "milestone:complete")).toBe("all");
  for (const role of ["compliance", "finance", "office_manager", "managing_broker", "agent", "admin"] as const) {
    expect(scopeFor(role, "milestone:complete")).toBeUndefined();
  }
});
test("system health is for office managers, managing brokers and admins", () => {
  expect(Object.keys(permissionsFor("admin"))).toContain("system:health");
  expect(Object.keys(permissionsFor("agent"))).not.toContain("system:health");
});
```

Run `npm test -w @brokerflow/security`. Expected: FAIL (module not found). This run also proves that Jest itself starts in ESM mode. **If Jest cannot run ESM here (as opposed to the test failing), stop and report; do not fall back to Vitest.**

- [ ] **Step 3: Implement.** `permissions.json`:

```json
{
  "transaction:read":   { "coordinator": "all", "compliance": "all", "finance": "all", "office_manager": "all",
                          "managing_broker": "all", "agent": "own", "admin": "all" },
  "transaction:create": { "coordinator": "all", "agent": "own" },
  "milestone:complete": { "coordinator": "all" },
  "system:health":      { "office_manager": "all", "managing_broker": "all", "admin": "all" }
}
```

`src/permissions.ts` imports the JSON with `with { type: "json" }`, derives `Permission` from its keys, and exports `scopeFor` and `permissionsFor`. Run the tests → PASS.

- [ ] **Step 4: Refresh tokens, test first.** `src/refresh-tokens.test.ts` (against `MemoryRefreshStore`) covers:
  - `issue` returns 43+ URL-safe characters (32 random bytes, base64url);
  - `rotate` returns a new token for the same user, and the old token can't rotate again;
  - **reuse:** rotating an already-rotated token throws `RefreshTokenReuse` *and* the newest token in the family is revoked;
  - an expired token throws `InvalidRefreshToken`;
  - `revoke` revokes the family;
  - the store never sees the raw token, only `sha256(token)` in hex.

Implementation core:

```ts
export interface RefreshRecord { userId: string; familyId: string; expiresAt: number; rotated: boolean }
export interface RefreshStore {
  get(hash: string): Promise<RefreshRecord | undefined>;
  put(hash: string, record: RefreshRecord): Promise<void>;
  markRotated(hash: string): Promise<boolean>;          // false if it was already rotated (atomic)
  revokeFamily(familyId: string): Promise<void>;
  isFamilyRevoked(familyId: string): Promise<boolean>;
}

export class RefreshTokens {
  constructor(private store: RefreshStore, private ttlSeconds = 8 * 3600, private now = () => Date.now()) {}

  async issue(userId: string, familyId = randomUUID()): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await this.store.put(sha256(token), { userId, familyId, expiresAt: this.now() + this.ttlSeconds * 1000, rotated: false });
    return token;
  }

  async rotate(token: string): Promise<{ userId: string; token: string }> {
    const hash = sha256(token);
    const record = await this.store.get(hash);
    if (!record || record.expiresAt <= this.now() || (await this.store.isFamilyRevoked(record.familyId))) {
      throw new InvalidRefreshToken();
    }
    if (!(await this.store.markRotated(hash))) {
      await this.store.revokeFamily(record.familyId);
      throw new RefreshTokenReuse();
    }
    return { userId: record.userId, token: await this.issue(record.userId, record.familyId) };
  }

  async revoke(token: string): Promise<void> {
    const record = await this.store.get(sha256(token));
    if (record) await this.store.revokeFamily(record.familyId);
  }
}
```

`RedisRefreshStore`:
- keys `bf:rt:<hash>` (JSON, expires at the TTL) and `bf:rtf:<familyId>:revoked` (expires at the TTL);
- `markRotated` uses a Lua script that sets `rotated` only if it was false, so it is atomic.

It is tested in Task 4 with a Testcontainers Redis.

- [ ] **Step 5: Passwords, access tokens and the dev-secret guard.**
  - Passwords: port `UserDirectory`'s scrypt into `hashPassword` and `verifyPassword`, comparing in constant time. Tests: round trip; a wrong password fails; a malformed hash fails.
  - Access tokens: move `TokenService` from the gateway into `AccessTokens`. Tests: round trip; an expired token is rejected; a wrong audience is rejected; an unknown role is rejected. Claims: `sub`, `name`, `username`, `email`, `role`.
  - `assertNoDevSecrets`: throws an error that lists the variable names (never their values) when `APP_ENV === "production"` and any of the given keys starts with `dev-only-`.
- [ ] **Step 6: Verify.** `npm test -w @brokerflow/security` passes with ≥ 90% lines, and `npm run lint -w @brokerflow/security` is clean.
- [ ] **Step 7: Commit** `feat(security): permission matrix, refresh tokens and password hashing`.

---

### Task 4: Jest everywhere in Node; Testcontainers for database tests; coverage gates

**Files:**
- Jest for gateway, web-server, commission-node and the Node observability kit:
  - add `jest.config.js` (copy Task 3's, with each package's threshold);
  - delete `vitest.config.ts`;
  - replace `vitest` imports with `@jest/globals`;
  - rename `vi.fn`/`vi.spyOn` to `jest.fn`/`jest.spyOn`.
- `tools/go-coverage-gate.mjs`: add `--critical <path-substring>=<pct>`; drop `--integration`.
- Testcontainers replaces `TEST_DATABASE_URL`:
  - Go (`github.com/testcontainers/testcontainers-go/modules/postgres`): `platform/observability/go/run_test.go`, `services/transaction-go/internal/store/postgres_test.go`.
  - Node (`@testcontainers/postgresql`, `@testcontainers/redis`): `platform/observability/node/src/db.test.ts`; the new `platform/security/src/redis-store.test.ts`.
  - Python (`testcontainers[postgres]`): `platform/observability/python/tests`, `services/partner-python/tests`.
- `turbo.json`: test `env` gets `["DOCKER_HOST", "TESTCONTAINERS_*", "REQUIRE_TESTCONTAINERS"]`; drop `TEST_DATABASE_URL`.
- Each package's threshold → 80, with critical paths at 90 (gateway: `coverageThreshold: { global: { lines: 80 }, "./src/auth/": { lines: 90 } }`; transaction-go: `--critical internal/domain=90`).
- `docs/runbook.md`: Testcontainers setup on Windows with Podman.

**Interfaces:**
- Each language gets one helper: a "start Postgres, or skip" function with this rule. No container runtime and `REQUIRE_TESTCONTAINERS` unset → skip with a notice, and drop the file from coverage. `REQUIRE_TESTCONTAINERS=true` (set in CI) → fail instead.
  - Go `observability.TestPostgres(t) string` (lives in a `testsupport` sub-package so it doesn't pull Testcontainers into service binaries) returns a DSN.
  - Node `startPostgres(): Promise<{ url: string; stop(): Promise<void> }>` and `startRedis()`, from `@brokerflow/observability/testing`.
  - Python `postgres_url()` pytest fixture in `brokerflow_observability.testing`.

- [ ] **Step 1: Prove Testcontainers on this machine first,** with the Go platform DB test.
  - On Windows with Podman, `DOCKER_HOST=npipe:////./pipe/docker_engine`.
  - If the reaper (Ryuk) fails under Podman, set `TESTCONTAINERS_RYUK_DISABLED=true` and record that in the runbook.
  - Expected: `go test ./...` in `platform/observability/go` runs the DB test (not skipped) and passes.
- [ ] **Step 2: Go gate.**

```js
// tools/go-coverage-gate.mjs  —  usage: go-coverage-gate.mjs coverage.out 80 [--critical internal/domain=90 ...]
// Excludes /gen/ and /cmd/. Prints overall and per-critical-path coverage; exits 1 if any is below its threshold.
```

  Test it in `tools/go-coverage-gate.test.mjs` (node:test) with two sample profiles: one passing, one failing on a critical path.
- [ ] **Step 3: Move the Node packages to Jest and the database tests to Testcontainers.** Keep every existing test case. Add the `RedisRefreshStore` tests: `markRotated` is atomic under 20 concurrent calls (exactly one `true`); revoking a family makes `isFamilyRevoked` true.
- [ ] **Step 4: Verify.** Unset `TEST_DATABASE_URL`, stop and remove `brokerflow-test-db`, then run `npm test`. Every package passes, at ≥ 80% (≥ 90% on critical paths), with the database tests actually running. `npm run test:tools` passes.
- [ ] **Step 5: Commit** `test: jest for node, testcontainers for databases, 80/90 coverage gates`.

---

### Task 5: Contract additions; scoped reads and stats in transaction-go

**Files:**
- `contracts/thrift/common.thrift`, `contracts/thrift/transaction.thrift`, then codegen.
- `services/transaction-go/internal/domain/stats.go`, `stats_test.go`
- `services/transaction-go/internal/store/{store.go,memory.go,postgres.go,contract_test.go}`
- `services/transaction-go/internal/handler/{handler.go,handler_test.go}`

**Interfaces:**

```thrift
// common.thrift — fields 4–6 are optional, so this is wire-compatible with phase-0 callers
struct RequestContext {
  1: required string requestId
  2: required string userId
  3: required string role
  4: optional string correlationId
  5: optional string email
  /** "all" (default) or "own": only records where the caller is a party. */
  6: optional string scope
}
```

```thrift
// transaction.thrift
struct TransactionStats {
  1: map<TransactionStatus, i32> byStatus
  2: map<MilestoneHealth, i32> milestonesByHealth   // ACTIVE transactions only, health computed as of today
}
service TransactionService extends common.HealthService {
  // ...existing four methods...
  TransactionStats getStats(1: common.RequestContext rc)
}
```

- [ ] **Step 1: Failing store test** in `contract_test.go`, run against both stores. The assertion style follows the existing tests in that file; `require` below is shorthand.

```go
func testOwnScope(t *testing.T, s store.Store) {
	ctx := context.Background()
	mine := createWithAgent(t, s, "agent@brokerflow.example")   // party BUYER_AGENT with that email
	_ = createWithAgent(t, s, "someone@else.example")
	scope := store.Scope{Own: true, Email: "Agent@BrokerFlow.example"} // case-insensitive
	page, err := s.List(ctx, scope, store.Filter{}, store.Page{Page: 1, Size: 20})
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	require.Equal(t, mine.ID, page.Items[0].ID)
	_, err = s.Get(ctx, scope, page.Items[0].ID)
	require.NoError(t, err)
	other := /* id of the second */ ""
	_, err = s.Get(ctx, scope, other)
	require.ErrorIs(t, err, store.ErrNotFound) // not "forbidden": don't reveal it exists
}
```

- [ ] **Step 2: Implement scoping.**
  - `store.Scope{Own bool; Email string}`. Postgres adds this when `Own` is set:

    ```sql
    AND EXISTS (SELECT 1 FROM parties p WHERE p.transaction_id = t.id AND p.role IN ('BUYER_AGENT','LISTING_AGENT') AND lower(p.email) = lower($n))
    ```

    The memory store mirrors it.
  - The handler builds `Scope` from `rc.Scope == "own"` and `rc.Email`. An empty email with own scope gives an empty result.
  - `completeMilestone` with own scope → `NotFound` (agents have no `milestone:complete`; the store still enforces scope).
- [ ] **Step 3: Stats, test first.**

```go
// domain.Stats(today, []TransactionWithMilestones) -> (byStatus map[Status]int, byHealth map[Health]int)
// byHealth counts milestones of ACTIVE transactions only, using the existing Health() rule.
```

  - Store: `Stats(ctx, scope, today)`.
  - Handler: `GetStats`.
  - Tests: the domain table test, a store contract test (scoped and unscoped), a handler test.
- [ ] **Step 3b: Fix the generated Go code.** Regenerated Go code from the `map<enum,…>` fields compiles. If Thrift's Node generator emits enum map keys as strings, the gateway mapper handles that in Task 7.
- [ ] **Step 4: Verify.** `npm test -w @brokerflow/transaction-go` passes, with `internal/domain` ≥ 90%.
- [ ] **Step 5: Commit** `feat(transaction): caller scope, correlation id and stats`.

---

### Task 6: `contracts/api`: REST schemas with Zod

**Files:**
- Create in `contracts/api/`:
  - config: `package.json` (`@brokerflow/api-contracts`), `tsconfig*.json`, `jest.config.js`
  - source: `src/index.ts`, `src/transactions.ts`, `src/auth.ts`, `src/errors.ts`, `src/system.ts`
  - tests: `src/*.test.ts`

**Interfaces:**
- Produces Zod schemas and inferred types for:
  - `LoginRequest`, `LoginResponse`, `RefreshRequest`
  - `PartyInput`, `CreateTransactionRequest`, `TransactionFilter`, `CompleteMilestoneRequest`
  - `Transaction`, `TransactionPage`, `TransactionStats`
  - `ApiErrorBody`, `SystemHealth`
  - `SessionView` (user and permissions)

  Plus `toFieldErrors(error: ZodError): { field: string; message: string }[]`, with dotted paths such as `parties.0.email`.

- [ ] **Step 1: Failing tests** for `CreateTransactionRequest`:
  - It requires `propertyAddress` (trimmed, 5–200 characters), `office` (1–100), ISO `acceptedDate` and `closingDate`, and 1–10 parties.
  - `closingDate` must be after `acceptedDate`; the error is on the `closingDate` path.
  - A party's `email`, when present, is a valid email.
  - Party `role` is one of `buyer | seller | buyer_agent | listing_agent | lender`.
  - `toFieldErrors` returns dotted paths.
- [ ] **Step 2: Implement.** Response schemas match today's `toDealDto` output (renamed). Lowercase enum names stay.
- [ ] **Step 3: Verify.** Tests pass with ≥ 80% coverage; lint is clean.
- [ ] **Step 4: Commit** `feat(contracts): zod schemas for the public api`.

---

### Task 7: Gateway: roles, permission matrix, refresh tokens, validation, audit, correlation

**Files:**
- Modify, under `platform/gateway/src/`:
  - `auth/users.ts`: 7 demo users with emails; uses `hashPassword`/`verifyPassword` from `@brokerflow/security`.
  - Delete `auth/tokens.ts`; use `AccessTokens` and `RefreshTokens`.
  - `middleware/auth.ts`: `authenticate` plus `requirePermission(p)`, which sets `ctx.state.scope`.
  - `middleware/correlation.ts` (new).
  - `audit.ts` (new).
  - `routes/auth.ts`: login, refresh, logout.
  - `routes/transactions.ts`: Zod validation; scope passed into `RequestContext`; new `GET /transactions/stats`.
  - `routes/system.ts`: requires `system:health`.
  - `routes/me.ts` (new): `GET /api/v3/me` returns the user and permissions.
  - `config.ts`: `REDIS_URL`, `ACCESS_TOKEN_TTL` (default 900), `REFRESH_TOKEN_TTL` (default 28800), `APP_ENV`.
  - `main.ts`: Redis client; `assertNoDevSecrets(process.env, ["JWT_SECRET", "DEMO_USER_PASSWORD"])`.
  - `clients.ts`: `getStats`; the `X-Correlation-Id` header on Thrift calls.
- Tests: split `gateway.test.ts` into `auth.test.ts`, `transactions.test.ts`, `permissions.test.ts`, `system.test.ts`. They use `MemoryRefreshStore` and fake clients.

**Interfaces:**
- **`POST /api/v3/auth/login`** `{ username, password }` → `200 { accessToken, refreshToken, expiresIn, user: { id, username, name, email, role, permissions } }`. Unknown user or wrong password → 401 `invalid_credentials`. Both outcomes are audited.
- **`POST /api/v3/auth/refresh`** `{ refreshToken }` → 200, same shape. Reuse → 401 `refresh_token_reused` (audited at warn level). Invalid or expired → 401 `invalid_refresh_token`.
- **`POST /api/v3/auth/logout`** `{ refreshToken }` → 204, and the family is revoked.
- **Route permissions:**

  | Route | Permission |
  |---|---|
  | `GET /transactions`, `GET /transactions/:id`, `GET /transactions/stats` | `transaction:read` |
  | `POST /transactions` | `transaction:create` |
  | `POST /transactions/:id/milestones/:milestoneId/complete` | `milestone:complete` |
  | `GET /system/health` | `system:health` |
  | `GET /me` | any signed-in user |

  A missing permission → 403 `forbidden`.
- **Agents creating a transaction:** with `transaction:create` at scope `own`, the request must include a `buyer_agent` or `listing_agent` party whose email equals the agent's (case-insensitive). Otherwise → 400 `validation_failed`, field `parties`, message "Add yourself as the buyer's agent or listing agent."
- **Correlation ID:** accept `X-Correlation-Id` (≤ 100 characters, `[A-Za-z0-9._-]`) or generate a UUID. Echo it in the response header, put it in `RequestContext.correlationId`, and send it as a header on Thrift calls. Phase-1 spans get the attribute `brokerflow.correlation_id` from Task 9.
- **Audit:** `audit(ctx, { action, resource?, outcome: "success" | "denied" | "failure" })` writes one pino line:

  ```
  { event: "audit", actor, role, action, resource, outcome, correlation_id, request_id }
  ```

  It covers every mutating route and every auth event. 403s are audited as `denied`.

- [ ] **Step 1: Failing permission-matrix test, generated from the data:**

```ts
import permissions from "@brokerflow/security/permissions.json" with { type: "json" };
const ROUTES = [
  { method: "get",  path: "/api/v3/transactions", permission: "transaction:read" },
  { method: "get",  path: "/api/v3/transactions/stats", permission: "transaction:read" },
  { method: "post", path: "/api/v3/transactions", permission: "transaction:create", body: validCreateBody },
  { method: "post", path: "/api/v3/transactions/t-1/milestones/m-1/complete", permission: "milestone:complete", body: {} },
  { method: "get",  path: "/api/v3/system/health", permission: "system:health" },
] as const;
for (const role of ROLES) for (const r of ROUTES) {
  const allowed = role in (permissions as Record<string, Record<string, string>>)[r.permission];
  test(`${role} ${r.method.toUpperCase()} ${r.path} → ${allowed ? "allowed" : "403"}`, async () => {
    const res = await request(app)[r.method](r.path).set(authFor(role)).send(r.body ?? undefined);
    allowed ? expect(res.status).not.toBe(403) : expect(res.status).toBe(403);
  });
}
```

  `request(app)` and `authFor(role)` stand for the existing helpers in `src/test-helpers.ts` (a real server on a free port plus signed tokens); extend them rather than adding supertest. `validCreateBody` for the agent includes the agent as `buyer_agent`. Run it → FAIL.
- [ ] **Step 2: Implement** `requirePermission` and the routes until it passes.
- [ ] **Step 3: Refresh flow tests.**
  - A login → refresh → refresh chain works.
  - Replaying the first refresh token → 401 `refresh_token_reused`, and the newest token then fails.
  - Logout revokes.
  - An access token older than its TTL → 401 (use an injected clock).
- [ ] **Step 4: Remaining tests.**
  - Zod validation: a bad body → 400 with field paths. The existing idempotency, conflict, not-found and unavailable mappings still pass.
  - The scope and email in `RequestContext` for an agent.
  - The correlation header is echoed and generated.
  - The audit line's fields (capture the pino destination).
  - `assertNoDevSecrets` is wired up.
- [ ] **Step 5: Verify.** Tests pass with ≥ 80% (`src/auth` ≥ 90%), and lint is clean.
- [ ] **Step 6: Commit** `feat(gateway): seven roles, permission matrix, refresh tokens, audit and correlation`.

---

### Task 8: Web server: Redis sessions, transparent refresh, permissions, correlation

**Files:**
- Under `apps/web-server/src/`:
  - `session.ts`: `RedisSessionStore` (with the same `get`/`set`/`destroy` as `MemorySessionStore`, which stays for tests).
  - `app.ts`: idle `maxAge` 30 min, rolling; absolute 8 h via `session.createdAt`.
  - `gateway-client.ts`: `withFreshToken`.
  - `routes/bff.ts`: login stores both tokens and the user; logout calls the gateway logout; `/bff/session` returns `{ user, permissions, flags, experiments }`; `/bff/views/transaction/:id`; the `/bff/api/{*path}` proxy refreshes and retries once on 401.
  - `middleware/correlation.ts`.
  - `config.ts`: `REDIS_URL`, `APP_ENV`.
  - `main.ts`: `assertNoDevSecrets(env, ["SESSION_SECRET"])`.
- Tests: `refresh.test.ts` (new), plus `redis-session.test.ts` using Testcontainers Redis.

**Interfaces:**
- Session payload `{ accessToken, refreshToken, accessExpiresAt, user, permissions, createdAt }`. Its key in Redis is `bf:sess:<id>`.
- `withFreshToken(session, call)`:
  - if `accessExpiresAt - now < 60 s`, refresh first;
  - if the call returns 401, refresh once and retry;
  - if the refresh fails, destroy the session and answer 401.
- Correlation: as in the gateway. It is forwarded to the gateway as `X-Correlation-Id`.

- [ ] **Step 1: Failing tests** with a fake gateway (an in-process Koa server):
  - proactive refresh near expiry;
  - a reactive refresh on 401 retries exactly once;
  - a failed refresh clears the session (the next `/bff/session` → 401);
  - a session older than 8 h → 401 even with activity;
  - logout calls the gateway logout with the refresh token.
- [ ] **Step 2: Implement.**
- [ ] **Step 3:** Redis store tests: set, get, TTL honoured, destroy.
- [ ] **Step 4: Verify.** Tests pass with ≥ 80%; lint is clean.
- [ ] **Step 5: Commit** `feat(web-server): redis sessions with transparent token refresh`.

---

### Task 9: OpenTelemetry in all three kits; remove Datadog

**Files:**
- **Go**, in `platform/observability/go/`:
  - delete `trace.go`; create `telemetry.go`;
  - `server.go` wraps handlers with `otelhttp.NewHandler`;
  - `db.go` adds `otelpgx` tracing to the pool;
  - `log.go` adds a slog handler that appends `trace_id` and `span_id` from context, and `correlation_id` from the request header.
- **Node**, in `platform/observability/node/`:
  - delete `src/tracing.ts`;
  - create `src/telemetry.ts` and `src/register.ts`;
  - `src/log.ts`: a pino `mixin` adding `trace_id` and `span_id`;
  - `package.json` `exports["./register"]`.
- **Python**, in `platform/observability/python/`: delete `trace.py`; create `telemetry.py`; `log.py` adds trace fields.
- Every service, gateway and web-server entrypoint:
  - Go: `stop := observability.StartTelemetry(ctx, name, version); defer stop()`.
  - Node: `node --import @brokerflow/observability/register dist/main.js` (Containerfile `CMD` and `start` script).
  - Python: `start_telemetry(app)` after building the app.
- Remove `dd-trace`, `ddtrace` and `dd-trace-go` from every manifest; remove the `datadog-agent` compose service, its profile and `stack:up:datadog`.

**Interfaces:**
- Telemetry starts only if `OTEL_EXPORTER_OTLP_ENDPOINT` is set. The resource is `service.name` (from `OTEL_SERVICE_NAME`, defaulting to the package name), `service.version`, and `deployment.environment` = `APP_ENV`.
- Exporters: OTLP/HTTP for traces and metrics; metric export interval 15 s.
- Instrumentation:
  - Go: `otelhttp`, `otelpgx`, runtime metrics (`go.opentelemetry.io/contrib/instrumentation/runtime`).
  - Node: `@opentelemetry/sdk-node` with `getNodeAutoInstrumentations({ "@opentelemetry/instrumentation-fs": { enabled: false } })` (covers http, koa, pg, ioredis), plus `@opentelemetry/host-metrics`.
  - Python: `FastAPIInstrumentor`, `PsycopgInstrumentor`, `SystemMetricsInstrumentor`.
- The gateway and web-server set the span attribute `brokerflow.correlation_id` on the active server span.

- [ ] **Step 1: Failing tests, per language,** using in-memory exporters:
  - Go `tracetest.NewSpanRecorder`: a request through `NewHandler` produces a server span, and a log line written inside the handler carries its `trace_id`.
  - Node `InMemorySpanExporter`: `startTelemetry({ exporter })` is a test hook, and a pino line inside an active span carries `trace_id`.
  - Python `InMemorySpanExporter`: same check with FastAPI's `TestClient`.
  - All three: telemetry is disabled (a no-op) when the endpoint is unset.
- [ ] **Step 2: Implement until green.** `git grep -niE "datadog|dd-trace|ddtrace|DD_"` → no matches outside history docs.
- [ ] **Step 3: Verify.** `npm test` passes for the three kits and every package that imports them.
- [ ] **Step 4: Commit** `feat(observability): opentelemetry in every service; remove datadog`.

---

### Task 10: compliance-node (Node.js) replaces the Python compliance service

**Files:**
- Create in `services/compliance-node/`:
  - config: `package.json`, `tsconfig*.json`, `jest.config.js`, `Containerfile`, `service.yaml` (port 9102, schema `compliance`, env adds `MINIO_*`, `DOCUMENTS_BUCKET`)
  - source: `src/main.ts`, `src/service.ts`, `src/storage.ts`
  - migrations: `migrations/001_init.sql`
  - tests: `src/*.test.ts`
- Delete `services/compliance-python-legacy/` and its uv workspace entry.
- Modify the compose service and the gateway health client.

**Interfaces:**
- `ComplianceService extends common.HealthService {}` (IDL unchanged) on `POST /thrift`. It uses `createServiceApp` from `@brokerflow/observability`, as commission-node does.
- `storage.ts`: `createDocumentStorage({ endPoint, port, useSSL, accessKey, secretKey, bucket })` returns `{ check(): Promise<void> }`, using the `minio` npm client. `check` throws if the bucket is missing.
- Readiness = database `SELECT 1` and `storage.check()`. Health `checks` = `{ database: "ok" | error, documents: "ok" | error }`.
- Migration (node-pg-migrate, SQL file) creates the owned records:

```sql
CREATE TABLE documents (id uuid PRIMARY KEY, transaction_id text NOT NULL, name text NOT NULL,
  content_type text NOT NULL, object_key text NOT NULL, version int NOT NULL DEFAULT 1,
  uploaded_by text NOT NULL, uploaded_at timestamptz NOT NULL DEFAULT now(), UNIQUE (transaction_id, name, version));
CREATE TABLE checklists (id uuid PRIMARY KEY, transaction_id text NOT NULL UNIQUE, items jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE reviews (id uuid PRIMARY KEY, transaction_id text NOT NULL, status text NOT NULL
  CHECK (status IN ('pending','approved','rejected')), reviewer_id text, notes text, decided_at timestamptz);
CREATE TABLE audit_events (id bigserial PRIMARY KEY, occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_id text NOT NULL, action text NOT NULL, resource_type text NOT NULL, resource_id text,
  correlation_id text, details jsonb NOT NULL DEFAULT '{}');
CREATE INDEX audit_events_resource ON audit_events (resource_type, resource_id, occurred_at);
```

- [ ] **Step 1: Failing tests.**
  - The health Thrift round trip reports `documents: ok` against a Testcontainers MinIO (`@testcontainers/minio`) with the bucket created.
  - Health is DOWN with `documents` set to the error when the bucket is missing.
  - The migration applies against Testcontainers Postgres, and the four tables exist.
- [ ] **Step 2: Implement.** Port anything still useful from the legacy Python service (only health and migrations existed), then delete it.
- [ ] **Step 3: Verify.** Tests pass with ≥ 80%; lint is clean; `podman build -f services/compliance-node/Containerfile .` succeeds and the image runs as non-root (`podman run --rm --entrypoint id <image>` → not uid 0).
- [ ] **Step 4: Commit** `feat(compliance): node.js compliance service with documents storage check`.

---

### Task 11: partner-python on FastAPI

**Files:**
- `platform/observability/python/src/brokerflow_observability/app.py`: `create_app(...)` returns `FastAPI`.
- Rename the `services/partner-python/src/partner_coordination` package → `partner_service`.
- `services/partner-python/src/partner_service/{app.py,main.py}` and `migrations/0002_owned_records.sql`.
- `pyproject.toml` (fastapi; replace starlette with the version FastAPI pins); root `pyproject.toml` ruff `known-first-party`.
- `services/partner-python/tests`.

**Interfaces:**
- `create_app(name, version, processor, ready=None) -> FastAPI` with these routes:
  - `POST /thrift`: raw body → the Thrift processor (as today);
  - `GET /healthz`, `GET /readyz`;
  - OpenAPI at `/docs`. This is the external REST surface for partners in phase 2.
- Migration:

```sql
CREATE TABLE partner_tasks (id uuid PRIMARY KEY, transaction_id text NOT NULL,
  partner_type text NOT NULL CHECK (partner_type IN ('escrow','title','mortgage','inspection','appraisal')),
  title text NOT NULL, due_at timestamptz NOT NULL, sla_hours int NOT NULL, assignee text,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE partner_status (id bigserial PRIMARY KEY, task_id uuid NOT NULL REFERENCES partner_tasks(id),
  status text NOT NULL CHECK (status IN ('assigned','in_progress','blocked','done','escalated')),
  note text, recorded_at timestamptz NOT NULL DEFAULT now(), recorded_by text NOT NULL);
```

- [ ] **Step 1: Failing tests** with FastAPI `TestClient`:
  - the Thrift health round trip;
  - `/healthz` → 200;
  - `/readyz` → 503 when the DB check raises;
  - `/openapi.json` lists `/healthz`;
  - the migration applies on Testcontainers Postgres and creates both tables.
- [ ] **Step 2: Implement.** `uv lock`; `uv run ruff check` is clean.
- [ ] **Step 3: Verify.** `npm test -w @brokerflow/partner-python` passes at ≥ 80%; the image builds and runs as uid 10001.
- [ ] **Step 4: Commit** `feat(partner): move the partner service to fastapi with its owned records`.

---

### Task 12: property-go, and owned-record tables for commission and back office

**Files:**
- Create in `services/property-go/`, copying `backoffice-go`'s structure:
  - Go module: `go.mod`, `cmd/property-go/main.go`
  - migrations: `migrations/00001_init.sql`, `migrations/embed.go`
  - tests: `internal/handler/handler_test.go`
  - packaging: `Containerfile`, `package.json`, `service.yaml` (port 9106, schema `property`)
- `contracts/thrift/property.thrift`: `service PropertyService extends common.HealthService {}` (namespace go `property`, py `brokerflow_contracts.property`). Run codegen.
- `go.work`, the gateway `ServiceName` and its health client, compose.
- Postgres init: add the `property` schema.
- Owned-record migrations for back office (goose) and commission (node-pg-migrate).

**Interfaces / SQL:**

```sql
-- property-go 00001_init.sql
CREATE TABLE properties (id uuid PRIMARY KEY, address text NOT NULL, city text NOT NULL, state text NOT NULL,
  postal_code text NOT NULL, property_type text NOT NULL, bedrooms int, bathrooms numeric(3,1), square_feet int,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE listings (id uuid PRIMARY KEY, property_id uuid NOT NULL REFERENCES properties(id), agent_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','active','pending','sold','withdrawn')),
  list_price_minor bigint NOT NULL, currency char(3) NOT NULL DEFAULT 'USD', published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE showings (id uuid PRIMARY KEY, listing_id uuid NOT NULL REFERENCES listings(id), scheduled_at timestamptz NOT NULL,
  visitor_name text NOT NULL, status text NOT NULL CHECK (status IN ('scheduled','completed','cancelled','no_show')),
  feedback text);
CREATE TABLE offers (id uuid PRIMARY KEY, listing_id uuid NOT NULL REFERENCES listings(id), buyer_name text NOT NULL,
  amount_minor bigint NOT NULL, currency char(3) NOT NULL DEFAULT 'USD',
  status text NOT NULL CHECK (status IN ('received','countered','accepted','rejected','withdrawn')),
  received_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz);
```

```sql
-- backoffice-go 00002_owned_records.sql
CREATE TABLE offices (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, region text NOT NULL);
CREATE TABLE teams (id uuid PRIMARY KEY, office_id uuid NOT NULL REFERENCES offices(id), name text NOT NULL,
  UNIQUE (office_id, name));
CREATE TABLE agents (id uuid PRIMARY KEY, email text NOT NULL UNIQUE, full_name text NOT NULL,
  office_id uuid REFERENCES offices(id), team_id uuid REFERENCES teams(id),
  status text NOT NULL CHECK (status IN ('onboarding','active','suspended','departed')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE licenses (id uuid PRIMARY KEY, agent_id uuid NOT NULL REFERENCES agents(id), state text NOT NULL,
  number text NOT NULL, expires_on date NOT NULL,
  verification text NOT NULL CHECK (verification IN ('pending','verified','rejected')), UNIQUE (state, number));
```

```sql
-- commission-node 002_owned_records.sql
CREATE TABLE commission_plans (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, agent_split_bps int NOT NULL
  CHECK (agent_split_bps BETWEEN 0 AND 10000), brokerage_fee_minor bigint NOT NULL DEFAULT 0,
  referral_bps int NOT NULL DEFAULT 0, active boolean NOT NULL DEFAULT true);
CREATE TABLE calculations (id uuid PRIMARY KEY, transaction_id text NOT NULL, plan_id uuid NOT NULL REFERENCES commission_plans(id),
  gross_minor bigint NOT NULL, breakdown jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','submitted','approved','rejected')),
  prepared_by text NOT NULL, approved_by text, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> prepared_by));   -- maker-checker
CREATE TABLE payouts (id uuid PRIMARY KEY, calculation_id uuid NOT NULL REFERENCES calculations(id), payee text NOT NULL,
  amount_minor bigint NOT NULL, currency char(3) NOT NULL DEFAULT 'USD',
  status text NOT NULL CHECK (status IN ('pending','generated','paid')), generated_at timestamptz);
```

- [ ] **Step 1: Failing tests:**
  - property-go handler health round trip;
  - each new migration applies on Testcontainers Postgres and the tables exist;
  - commission: the maker-checker `CHECK` rejects `approved_by = prepared_by`.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify.** `npm test` passes for the three services at ≥ 80%; `npm run validate:descriptors` → 8 valid (6 services, gateway, web-server).
- [ ] **Step 4: Commit** `feat: property service and owned-record tables for commission and back office`.

---

### Task 13: web-hydra on Tailwind and Zustand, with permission-driven navigation

**Files:**
- Under `apps/web-hydra/`:
  - Add Tailwind: `tailwindcss` and `@tailwindcss/vite` in `vite.config.ts`.
  - Replace `src/styles.css` with `src/index.css` (`@import "tailwindcss";` plus `@theme` tokens).
  - Create `src/store/session.ts` (Zustand); delete `src/session.tsx`.
  - Restyle `src/components/*` and `src/pages/*` with Tailwind classes.
  - Rename the deal page to `src/pages/TransactionPage.tsx`.
- Tests: update `App.test.tsx` and component tests.

**Interfaces:**
- `useSession()` (Zustand) exposes `{ user, permissions, flags, experiments, status: "loading" | "anonymous" | "signed-in", load(), login(u, p), logout(), can(permission): boolean }`.
- `@theme`:
  - colors: `--color-brand-700: #0F766E` (primary), `--color-accent-700: #0369A1`, and the existing neutral, success, warning and danger tokens converted to Tailwind;
  - font: the system stack.
- Navigation:
  - "Transactions" for `can("transaction:read")`;
  - "New transaction" for `can("transaction:create")`;
  - "Dashboard" for `can("transaction:read")` (added in Task 14);
  - "System" for `can("system:health")` when its flag is on.
  - `NewTransactionRoute` blocks without `transaction:create` (message: "Your role can't open new transactions.").

- [ ] **Step 1: Failing tests.**
  - Store: `can()` follows permissions; logout clears them.
  - Layout: the links shown for coordinator, finance, agent and admin permission sets.
  - The route guard blocks finance from `/transactions/new`.
- [ ] **Step 2: Implement.** Keep:
  - the skip link and focus management;
  - the error summary with `role=alert`;
  - visible labels and the health badges (icon + text);
  - focus rings (`focus-visible:ring-2`);
  - 44 px minimum targets on touch;
  - AA contrast.
- [ ] **Step 3: Verify.** `npm test -w @brokerflow/web-hydra` passes at ≥ 80%; `npm run build -w @brokerflow/web-hydra` succeeds.
- [ ] **Step 4: Commit** `feat(web-hydra): tailwind, zustand and permission-driven navigation`.

---

### Task 14: web-hydra forms, table and dashboard

**Files:**
- Under `apps/web-hydra/src/`:
  - `pages/NewTransactionPage.tsx`: React Hook Form, with `zodResolver(CreateTransactionRequest)` from `@brokerflow/api-contracts`.
  - `pages/TransactionsPage.tsx`: TanStack Table.
  - `pages/DashboardPage.tsx`: Recharts; new.
  - `api.ts`: `stats()`; types from `@brokerflow/api-contracts`.
  - `App.tsx`: the `/dashboard` route.
  - Tests for each page.

**Interfaces:**
- **Form:**
  - Field ids stay `f-propertyAddress`, `f-office`, `f-acceptedDate`, `f-closingDate`, `f-parties-N-*`.
  - Server `validation_failed` field paths (`parties.0.email`) map onto RHF errors via `setError`.
  - The error summary keeps focus; the idempotency key keeps `crypto.randomUUID()`.
  - For agents, the form pre-fills a `buyer_agent` party with the agent's name and email.
- **Table:**
  - Columns: address, office, status, next milestone, progress ("n of 6"), closing date.
  - Sorting is client-side on the current page.
  - Status filter, search and page live in URL search params (as today); server paging stays.
- **Dashboard:**
  - Bar chart "Transactions by status" from `stats.byStatus`.
  - Bar chart "Milestones by health" from `stats.milestonesByHealth`.
  - Each chart has a visible data table toggle for screen readers, and health colours match the badges.
  - The empty state reads "No transactions yet".

- [ ] **Step 1: Failing tests.**
  - Form: a closing date before the accepted date shows an inline error and focuses the summary; the server's field errors land on their fields; the agent pre-fill.
  - Table: sorting by closing date; the URL filter round trip.
  - Dashboard: the charts get counts (assert through the data table); the empty state.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify.** Tests pass at ≥ 80%; the build succeeds.
- [ ] **Step 4: Commit** `feat(web-hydra): react hook form, tanstack table and recharts dashboard`.

---

### Task 15: Root compose stack: Redis, MinIO, the observability stack, and the doc's startup

**Files:**
- Create:
  - `compose.yaml` (repo root); `.env.example` (repo root)
  - `deploy/podman/otel-collector.yaml`, `deploy/podman/prometheus.yml`
  - `deploy/podman/grafana/provisioning/datasources/datasources.yaml`, `deploy/podman/grafana/provisioning/dashboards/dashboards.yaml`, `deploy/podman/grafana/dashboards/brokerflow-services.json`
- Move `deploy/podman/postgres/*` (unchanged apart from the schema list).
- Delete `deploy/podman/compose.yaml` and `deploy/podman/.env.example`.
- Modify:
  - `tools/make-env.mjs` → writes the root `.env`; script `env:generate`.
  - Root `package.json` scripts:
    - `dev`: `turbo run dev --filter=@brokerflow/web-hydra`
    - `stack:up`: `podman compose up -d --build --wait --wait-timeout 600`
    - `stack:down`, `stack:reset` (`down --volumes`), `stack:logs`, `stack:ps`
  - `apps/web-hydra/package.json` `dev`: `vite --host 127.0.0.1`, with the proxy reading `WEB_PORT` from the root `.env`.
  - `.gitignore`: `.env` (root).
  - `turbo.json`: a `dev` task (`cache: false`, `persistent: true`).

**Interfaces:**
- Containers, in compose order: `postgres`, `redis`, `minio`, `minio-init` (one-shot `mc mb --ignore-existing local/documents`), `otel-collector`, `jaeger`, `prometheus`, `grafana`, `transaction-go`, `compliance-node`, `property-go`, `partner-python`, `commission-node`, `backoffice-go`, `gateway`, `web-server`.
- Images:
  - `postgres:16-alpine` (built with init)
  - `redis:7-alpine` (`--requirepass`)
  - `quay.io/minio/minio` and `quay.io/minio/mc`
  - `otel/opentelemetry-collector-contrib`
  - `jaegertracing/jaeger:2`
  - `prom/prometheus`, `grafana/grafana`
  
  Pin each third-party image to the tag current at build time, and record the tags in the compose file.
- `.env.example` keys, every secret prefixed `dev-only-`:

```dotenv
APP_ENV=development
BROKERFLOW_VERSION=0.2.0
WEB_PORT=8080
GATEWAY_PORT=8081
GRAFANA_PORT=3000
JAEGER_PORT=16686
PROMETHEUS_PORT=9090
MINIO_CONSOLE_PORT=9001
POSTGRES_PORT=55432
POSTGRES_PASSWORD=dev-only-postgres
TRANSACTIONS_DB_PASSWORD=dev-only-transactions
COMPLIANCE_DB_PASSWORD=dev-only-compliance
PROPERTY_DB_PASSWORD=dev-only-property
PARTNER_DB_PASSWORD=dev-only-partner
COMMISSION_DB_PASSWORD=dev-only-commission
BACKOFFICE_DB_PASSWORD=dev-only-backoffice
REDIS_PASSWORD=dev-only-redis
MINIO_ROOT_USER=brokerflow
MINIO_ROOT_PASSWORD=dev-only-minio-password
JWT_SECRET=dev-only-jwt-secret-at-least-32-characters
SESSION_SECRET=dev-only-session-secret-at-least-32-chars
DEMO_USER_PASSWORD=dev-only-demo-password
GRAFANA_ADMIN_PASSWORD=dev-only-grafana
```

- **Collector:**
  - receiver `otlp` (http :4318);
  - processors `memory_limiter`, `batch`;
  - exporters `otlp/jaeger` (`jaeger:4317`, insecure) and `prometheus` (`0.0.0.0:8889`, `resource_to_telemetry_conversion: { enabled: true }`);
  - pipelines `traces` → jaeger, `metrics` → prometheus.
- **Prometheus** scrapes `otel-collector:8889` every 15 s.
- **Grafana:**
  - anonymous Viewer access; admin password from `.env`;
  - data sources Prometheus (default) and Jaeger.
- **Dashboard "BrokerFlow services":**
  - template variable `service` = `label_values(http_server_request_duration_seconds_count, service_name)`;
  - panels:
    - Request rate: `sum by (service_name) (rate(http_server_request_duration_seconds_count{service_name=~"$service"}[1m]))`
    - p95 response time: `histogram_quantile(0.95, sum by (le, service_name) (rate(http_server_request_duration_seconds_bucket{service_name=~"$service"}[5m])))`
    - Error rate: the 5xx share, using `http_response_status_code=~"5.."`
    - Throughput: completed (2xx) requests per minute
    - CPU and memory: from the runtime and host metric names verified in Step 3.
- **Healthchecks:**
  - every service as today;
  - `redis-cli -a … ping`;
  - MinIO `mc ready local`;
  - collector `:13133` (health_check extension);
  - Jaeger `:16686`, Prometheus `/-/ready`, Grafana `/api/health`.
- Every app container gets `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318`, `OTEL_SERVICE_NAME=<name>`, `OTEL_SEMCONV_STABILITY_OPT_IN=http` and `APP_ENV`.

- [ ] **Step 1: Stop the first-pass stack and remove its volumes.** Its data is demo-only and the schema names change:

  ```
  podman compose -f <old path> --env-file deploy/podman/.env down --volumes
  ```

  Run this before deleting the old compose file. Leave the user's `deploy/podman/.env` in place and tell them it is no longer used.
- [ ] **Step 2: Bring the stack up the doc's way,** timing it:
  - `cp .env.example .env` (only if `.env` doesn't exist)
  - `podman compose up -d --wait`
  - `npm install`
  - `npm run dev` (in the background)

  Expected:
  - 15 containers healthy and `minio-init` exited 0;
  - http://127.0.0.1:8080 and http://127.0.0.1:5173 serve web-hydra;
  - Grafana, Jaeger and Prometheus answer on their ports.
- [ ] **Step 3: Check the telemetry with real traffic.**
  - Create a transaction through `http://127.0.0.1:8080/bff/...`.
  - Jaeger shows one trace containing spans from `web-server`, `gateway` and `transaction-go`, including the Postgres span.
  - Prometheus has `http_server_request_duration_seconds_count` for all 8 app services.
  - Fix the dashboard's CPU and memory queries to the metric names actually present, and confirm every panel shows data.
- [ ] **Step 4: Check the security of the running stack.**
  - Every app container runs as non-root: `podman exec <c> id` is never uid 0.
  - `APP_ENV=production podman compose up gateway` refuses to start, and its log lists the variable names (not their values).
- [ ] **Step 5: Commit** `feat(deploy): root compose with redis, minio and the observability stack`.

---

### Task 16: `tests/integration`: API tests against the running stack

**Files:**
- Create in `tests/integration/`:
  - `package.json` (`@brokerflow/tests-integration`; `test` runs only when `STACK_URL` is set, otherwise prints "skipped: start the stack and set STACK_URL"), `jest.config.js`
  - `src/env.ts` (reads `DEMO_USER_PASSWORD` from the root `.env` or the environment, without logging it)
  - suites: `src/auth.test.ts`, `src/permissions.test.ts`, `src/scope.test.ts`, `src/transactions.test.ts`, `src/tracing.test.ts`
- Root script: `test:integration`.

**Interfaces:**
- `STACK_URL` (default `http://127.0.0.1:8081`, the gateway), `WEB_URL` (default `http://127.0.0.1:8080`), `JAEGER_URL` (default `http://127.0.0.1:16686`).

- [ ] **Step 1: Write the suites.**
  - **Auth:** all 7 users can sign in; refresh rotation; reuse detection revokes the family; logout; a wrong password → 401.
  - **Permissions:** generated from `permissions.json` exactly as in Task 7, but over HTTP against the real gateway.
  - **Scope:**
    - The coordinator creates T1 with `buyer_agent` email `agent@brokerflow.example`, and T2 without it.
    - The agent's list contains T1 but not T2; `GET /transactions/T2` → 404.
    - The agent creates T3 with themself as the agent → 201; without themself → 400 `parties`.
  - **Transactions:** an idempotent replay returns the same id; Zod field errors; closing early → 409; stats change after a create.
  - **Tracing:**
    - Sign in through `WEB_URL` (cookie jar) and create a transaction with `X-Correlation-Id: it-<uuid>`.
    - Poll `GET {JAEGER_URL}/api/traces?service=web-server&tags={"brokerflow.correlation_id":"it-<uuid>"}` for up to 30 s.
    - Expect one trace whose processes include `web-server`, `gateway` and `transaction-go`.
- [ ] **Step 2: Run against the Task 15 stack** with `npm run test:integration` → all pass.
- [ ] **Step 3: Commit** `test: api integration suite against the compose stack`.

---

### Task 17: `tests/contract`: IDL compatibility and conformance

**Files:**
- Create in `tests/contract/`:
  - `package.json` (`@brokerflow/tests-contract`), `jest.config.js`
  - `src/idl-json.ts` (runs `thrift --gen json` in the codegen image on a folder of IDL files and returns the parsed JSON)
  - `src/compat.ts`, `src/compat.test.ts` (unit tests of the rules on small IDL fixtures)
  - `src/idl-compat.test.ts` (current IDL against the baseline)
  - `src/conformance.test.ts` (against the running services)
- Root scripts: `test:contract` (both), `test:contract:static` (compat only, no stack needed).

**Interfaces:**
- **Baseline:** `CONTRACT_BASELINE_REF` (default `origin/main`). The baseline IDL is read with `git show <ref>:contracts/thrift/<file>`.
  - If `contracts/thrift` doesn't exist at the baseline (the first realignment merge), the test logs "no baseline" and passes.
  - A file new since the baseline is fine.
  - A file removed since the baseline is a violation.
- **`compat.ts` rules** (each violation is `{ file, path, rule, detail }`):

```ts
// Structs and exceptions, matched by name:
//   removed-field        a baseline field key is missing
//   field-type-changed   same key, different type (compare the full typeId/type JSON)
//   made-required        optional/default in baseline, required now
//   new-required-field   a new field key that is required
// Enums: removed-enum-value (name gone) and renumbered-enum-value (same name, new value)
// Services: removed-method; argument key removed or type changed (argument-changed);
//           return type changed (return-changed); a declared exception removed is allowed, a new one is allowed.
// Renamed fields (same key and type, different name) are allowed: wire-compatible; reported as a warning.
export function compareIdl(baseline: ThriftJson, current: ThriftJson): Violation[];
```

- **Conformance:** the services (`transaction-go` 9101, `compliance-node` 9102, `partner-python` 9103, `commission-node` 9104, `backoffice-go` 9105, `property-go` 9106) aren't published to the host, so this suite runs inside the compose network:

  ```
  podman compose --profile tests run --rm contract-tests
  ```

  `contract-tests` is a profile-only compose service built from `tests/contract`. It calls `http://<service>:<port>/thrift`. Every function in the IDL JSON is called through the generated Node client, with arguments built from their types (struct → empty instance, string → `""`, numbers → 0, list → `[]`). Rules:
  - pass: a normal reply, or a declared exception;
  - fail: `TApplicationException` (unknown method, internal error) or a transport error;
  - the test also fails if the IDL has a function with no call (the call list is built from the IDL, so coverage is automatic).

- [ ] **Step 1: Write and run the `compat.test.ts` fixtures.** Each rule fires on a minimal before/after pair, and a field rename is only a warning. `npm run test:contract:static` → PASS (no baseline yet).
- [ ] **Step 2: Conformance.** Add the `contract-tests` compose service (profile `tests`) and run `podman compose --profile tests run --rm contract-tests` → all 6 services pass.
- [ ] **Step 3: Commit** `test: contract compatibility and conformance suites`.

---

### Task 18: `tests/cypress` for the realigned app

**Files:**
- In `tests/cypress/`:
  - `cypress/e2e/transaction-timeline.cy.ts`: the renamed spec.
  - `cypress/e2e/roles.cy.ts`, `cypress/e2e/dashboard.cy.ts`: new.
  - `cypress/support/e2e.ts`: `cy.login(username)`.
  - `cypress.config.ts`: reads `DEMO_USER_PASSWORD` from the root `.env`.

**Interfaces:**
- `cy.login(username)` signs in through the UI using `cy.env(["DEMO_USER_PASSWORD"], { log: false })`.

- [ ] **Step 1: Write the specs.**
  - **Timeline:** today's flow under the new names: create → 6 milestones → complete earnest money with evidence → closing waits → the list shows "1 of 6".
  - **Roles:**
    - finance sees no "New transaction" and is blocked at `/transactions/new`;
    - the agent sees "New transaction", the form is pre-filled with them as the buyer's agent, and their list shows only their transactions;
    - admin sees "System".
  - **Dashboard:** both charts render, with counts matching the data tables.
- [ ] **Step 2: Run against the stack.** Download the Cypress binary only with the user's OK (several hundred MB). Command: `npx cypress install`, then `npm run e2e -w @brokerflow/tests-cypress`. Without the OK, leave this run to CI and say so.
- [ ] **Step 3: Commit** `test(e2e): transaction, roles and dashboard specs`.

---

### Task 19: CI: every doc quality gate

**Files:**
- `.github/workflows/ci.yml` (rewrite).
- `tools/build-images.mjs`: reads the `build` entries from `compose.yaml` and runs `buildah bud` (or `podman build` locally) per image, tagging `localhost/brokerflow/<service>:<version>`.
- `eslint.config.js` (adds `eslint-plugin-security`).
- Root `pyproject.toml` (ruff adds `S`).
- Go lint scripts (add `gosec`).

**Jobs:**
1. **checks** (ubuntu-latest, Docker available for Testcontainers, `REQUIRE_TESTCONTAINERS=true`):
   - setup Node 22, Go 1.27, uv;
   - `npm ci`; `uv sync --locked`;
   - codegen drift (`npm run codegen` + `git diff --exit-code contracts/`);
   - `npm run lint` (ESLint with security, tsc, go vet + gofmt + gosec, ruff with S);
   - `npm run validate:descriptors && npm run test:tools`;
   - `npm test` (the 80/90 gates);
   - `npm run test:contract:static`;
   - Trivy filesystem scan (`scan-type: fs`, `severity: CRITICAL`, `exit-code: 1`, ignore-unfixed);
   - `npm run build`.
2. **stack** (needs checks):
   - install Podman and Buildah;
   - `sudo node tools/build-images.mjs --engine buildah`;
   - Trivy image scan of every `localhost/brokerflow/*` image (CRITICAL fails);
   - `cp .env.example .env`;
   - `sudo podman compose up -d --no-build --wait --wait-timeout 600` (the compose provider runs against the rootful Podman socket, as in the first pass);
   - `npm run test:integration`;
   - `sudo podman compose --profile tests run --rm contract-tests`;
   - `npx cypress install && npm run e2e -w @brokerflow/tests-cypress`;
   - on failure, upload compose logs and Cypress screenshots.

Use each action's current major that runs on Node 24: `actions/checkout`, `actions/setup-node`, `actions/setup-go`, `astral-sh/setup-uv`, `aquasecurity/trivy-action`, `actions/upload-artifact`. Check each action's README for the version, and pin to a major.

- [ ] **Step 1: Write the workflow and helper.** Run `node tools/build-images.mjs --engine podman` locally → every image builds.
- [ ] **Step 2: Fix lint findings.** Run lint with the new security rules locally and fix the findings rather than suppressing them. Any suppression carries a one-line reason.
- [ ] **Step 3: Push the branch;** CI runs on push. Read the run with `gh run view`, fix failures, and repeat until both jobs are green.
- [ ] **Step 4: Commit** each fix as it lands; the final one is `ci: enforce the doc's quality gates`.

---

### Task 20: ADRs, descriptors and documentation

**Files:**
- Create `docs/adr/ADR-001-service-boundaries.md` … `ADR-008-observability-architecture.md`. Each uses the format Status / Context / Decision / Alternatives considered / Consequences, in 1–2 pages:
  - **001:** six services along the doc's domains, schema-per-service, no cross-schema access.
  - **002:** Thrift contract-first; codegen in a pinned container; committed generated code; compatibility rules (Task 17).
  - **003:** Node gateway; REST at the edge, Thrift inside; permission checks at the gateway; Koa web server as the BFF.
  - **004:** access JWT + rotating refresh tokens with reuse detection; server-side sessions in Redis; the permission matrix; resource scope; audit events.
  - **005:** idempotency key → `requestId` on creates; retries only for idempotent calls; timeouts.
  - **006:** Podman compose for local work; the root compose file; dev-only defaults with a production guard.
  - **007:** Kubernetes with Helm (values generated from descriptors), ArgoCD GitOps, Terraform. Decided now, built in phase 3.
  - **008:** OpenTelemetry everywhere → Collector → Jaeger and Prometheus → Grafana; log fields; why Datadog was dropped.
- `deploy/descriptors/service-descriptor.schema.json`: datastore may also declare `redis` and `objectStorage`; tier and port as now. Descriptors for all 8 services.
- `README.md`:
  - quick start = the doc's four commands;
  - URLs table;
  - the 7 demo users;
  - architecture;
  - repo map;
  - commands.
- `docs/runbook.md`: new layout, stack commands, Testcontainers on Windows, observability URLs, troubleshooting.
- Mark the first-pass spec and plan "Superseded by …" at the top. Delete `docs/srs-changes.md`.

- [ ] **Step 1: Write the docs.** `npm run validate:descriptors` → 8 valid. `git grep -n "pnpm\|Datadog\|deal-orchestrator"` → matches only in the superseded history docs and ADR-008's rationale.
- [ ] **Step 2: Commit** `docs: adrs, readme and runbook for the realigned layout`.

---

### Task 21: Verify everything and finish

- [ ] **Step 1: Cold start timing.**
  - Remove the BrokerFlow and third-party images: `podman rmi` on the images this stack uses, and nothing else.
  - Time the doc's four commands from a fresh clone in a temporary folder.
  - Record the minutes in the runbook; the target is < 15.
- [ ] **Step 2: Full local gate run.**
  - `npm run lint`, `npm test`, `npm run test:contract:static`, `npm run validate:descriptors`, `npm run test:tools`, `npm run build`;
  - with the stack up, `npm run test:integration` and the conformance run.
- [ ] **Step 3: UI walk-through in the built-in browser** at http://127.0.0.1:8080.
  - Sign in with the dev-only demo password from `.env.example`. It's a committed dev value; don't repeat it in chat.
  - Check as coordinator, agent, finance and admin. Take screenshots of the transactions table, the new-transaction form with errors, the timeline, and the dashboard.
  - Check Grafana (all panels have data) and the Jaeger trace.
- [ ] **Step 3b: Check the CI run** for the final commit: both jobs are green.
- [ ] **Step 4:** Use superpowers:finishing-a-development-branch.

## Self-review

- **Spec coverage:**
  - §3 → Tasks 1, 15, 20
  - §4 → Tasks 10–12
  - §5 → Task 2
  - §6 → Tasks 1, 6, 17
  - §7 → Tasks 3, 5, 7
  - §8 → Task 8
  - §9 → Tasks 13–14
  - §10 → Tasks 9, 15
  - §11 → Task 15
  - §12 → Tasks 4, 16–18
  - §13 → Tasks 4, 19
  - §14 → Task 20
  - §17 → Task 21
- **Type consistency:**
  - `RequestContext` fields 4–6 (Task 5) are used by the gateway (Task 7).
  - `scopeFor`, `permissionsFor`, `RefreshTokens` and `AccessTokens` (Task 3) are used in Tasks 7 and 8.
  - `CreateTransactionRequest` (Task 6) is used in Tasks 7 and 14.
  - `TransactionStats` and `getStats` (Task 5) are used in Tasks 7, 14 and 16.
  - Role ids match across Tasks 3, 7, 13, 16 and 18.
- **Known risks with an explicit stop or fallback:**
  - Jest ESM (Task 3, Step 2): stop and report.
  - Testcontainers on Podman/Windows (Task 4, Step 1): Ryuk off, documented.
  - Cypress download (Task 18, Step 2): needs the user's OK.
  - Dashboard metric names (Task 15, Step 3): verified against live Prometheus.
