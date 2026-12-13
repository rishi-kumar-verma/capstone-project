# BrokerFlow Nexus

BrokerFlow Nexus turns an accepted offer into a controlled, auditable transaction through closing and
commission payout. It is a polyglot monorepo: five domain services in **Go, Python and Node.js**,
Thrift contracts, a Koa gateway and BFF, a React web app, and a **Podman** runtime. There is no Java.

This first pass delivers the full skeleton plus one working vertical slice. A transaction coordinator
opens a transaction. The Transaction Service builds its six-milestone timeline, and the web app tracks each
milestone's health (on track, at risk, overdue, complete) until closing.

## Quick start

Prerequisites: Node.js 22+ (npm 10), Podman 5 with a running machine
(`podman machine start`) and a compose provider (`podman compose version`).

```sh
cp .env.example .env
podman compose up -d --wait
npm install
npm run dev
```

Open http://127.0.0.1:8080 (or the hot-reloading dev server on http://127.0.0.1:5173) and sign in as
`coordinator`. The password is `DEMO_USER_PASSWORD` in `.env`. Other demo users: `agent`,
`compliance`, `finance`, `office`, `broker`, `admin`. Grafana is on http://127.0.0.1:3000,
Jaeger on http://127.0.0.1:16686 and Prometheus on http://127.0.0.1:9090.

See [docs/runbook.md](docs/runbook.md) for operations and troubleshooting.

## Architecture

```
browser ──► bff (Koa, :8080) ──► gateway (Koa, :8081, /api/v3) ──Thrift/HTTP──► services ──► Postgres
            sessions, flags,       JWT auth, RBAC, JSON↔Thrift,                  one schema
            view composition,      request ids, experiments                      per service
            serves the React app
```

| Service | Language | Port | Schema | Phase 1 |
|---|---|---|---|---|
| `services/transaction-go` | Go | 9101 | `transaction` | Transactions, parties, milestone template, health rules, transitions |
| `services/compliance-node` | Node.js | 9102 | `compliance` | Health (database + MinIO documents bucket); documents, checklists, reviews, audit events |
| `services/partner-python` | Python (FastAPI) | 9103 | `partner` | Health, OpenAPI at `/docs`; partner tasks and status history |
| `services/commission-node` | Node.js (TS) | 9104 | `commission` | Health; commission plans, calculations (maker-checker), payouts |
| `services/backoffice-go` | Go | 9105 | `backoffice` | Health; offices, teams, agents, licenses |
| `services/property-go` | Go | 9106 | `property` | Health; properties, listings, showings, offers |

The design is in [docs/superpowers/specs/2026-12-13-brokerflow-nexus-design.md](docs/superpowers/specs/2026-12-13-brokerflow-nexus-design.md).
The SRS edits are in [docs/srs-changes.md](docs/srs-changes.md).

## Repository map

| Path | Contents |
|---|---|
| `contracts/thrift/` | Thrift IDL, the source of truth for service contracts |
| `packages/contracts-{go,py,ts}` | Generated Thrift code (`npm run codegen`; committed, checked for drift in CI) |
| `packages/platform-{go,py,ts}` | Shared service plumbing: Thrift-over-HTTP server, probes, JSON logs, OpenTelemetry, DB and migrations |
| `services/*` | The five domain services, each with `migrations/`, `Containerfile` and `service.yaml` |
| `platform/gateway` | APIv3 gateway |
| `apps/web-server` | Web BFF, which also serves the built web app |
| `apps/web-hydra` | React + Vite web app |
| `tests/cypress/` | Cypress tests against the running stack |
| `deploy/podman/` | `compose.yaml`, Postgres bootstrap, `.env.example` |
| `deploy/descriptors/` | Service descriptor JSON Schema (Nimbus/AppDomain-ready) |
| `tools/` | Codegen, env generator, descriptor validator, coverage and format gates |

## Commands

| Command | What it does |
|---|---|
| `npm run build` | Build every package (Turborepo) |
| `npm run test` | Unit + integration tests with the 70% line coverage gate |
| `npm run lint` | `go vet` + gofmt, ruff, eslint + `tsc --noEmit` |
| `npm run codegen` | Regenerate Go/Python/TypeScript code from `contracts/thrift/` (runs the Thrift compiler in a container) |
| `npm run validate:descriptors` | Validate every `service.yaml` |
| `npm run test:tools` | Tests for the repo tooling |
| `npm run stack:up` / `stack:down` / `stack:reset` | Start, stop, or stop and wipe the Podman stack |
| `npm run stack:ps` / `stack:logs` | Container health / follow logs |
| `npm run e2e` -w @brokerflow/tests-cypress | Cypress against http://127.0.0.1:8080 (run `npm exec -w @brokerflow/tests-cypress -- cypress install` once) |

Database and Redis tests start their own Postgres 16 and Redis 7 containers with Testcontainers, so
the Podman machine must be running (`podman machine start`). To skip them, set
`SKIP_CONTAINER_TESTS=true`; the coverage gates then leave out the files only those tests reach.
CI always runs them. Gates: 80% line coverage per package, 90% for critical logic
(`platform/security`, `services/transaction-go/internal/domain`).

Local toolchain for running tests outside containers: Go 1.27, Python 3.12 with uv 0.13, Node.js 22.
Run `uv sync --all-packages` once for the Python workspace.
