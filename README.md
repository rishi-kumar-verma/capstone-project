# BrokerFlow Nexus

BrokerFlow Nexus turns an accepted offer into a controlled, auditable transaction through closing and
commission payout. It is a polyglot monorepo: five domain services in **Go, Python and Node.js**,
Thrift contracts, a Koa gateway and BFF, a React web app, and a **Podman** runtime. There is no Java.

This first pass delivers the full skeleton plus one working vertical slice. A transaction coordinator
opens a deal. The Deal Orchestrator builds its six-milestone timeline, and the web app tracks each
milestone's health (on track, at risk, overdue, complete) until closing.

## Quick start

Prerequisites: Node.js 22+, pnpm 10 (`corepack enable`), Podman 5 with a running machine
(`podman machine start`) and a compose provider (`podman compose version`).

```sh
pnpm install
pnpm stack:up          # generates deploy/podman/.env, builds 8 images, starts them, waits until healthy
```

Open http://127.0.0.1:8080 and sign in as `coordinator`. The password is `DEMO_USER_PASSWORD` in
`deploy/podman/.env`. Other demo users: `compliance`, `finance`, `office`.

See [docs/runbook.md](docs/runbook.md) for operations and troubleshooting.

## Architecture

```
browser ──► bff (Koa, :8080) ──► gateway (Koa, :8081, /api/v3) ──Thrift/HTTP──► services ──► Postgres
            sessions, flags,       JWT auth, RBAC, JSON↔Thrift,                  one schema
            view composition,      request ids, experiments                      per service
            serves the React app
```

| Service | Language | Port | Schema | First pass |
|---|---|---|---|---|
| `services/deal-orchestrator` | Go | 9101 | `deal` | Deals, parties, milestone template, health rules, transitions |
| `services/compliance-documents` | Python | 9102 | `compliance` | Health + `documents` table |
| `services/partner-coordination` | Python | 9103 | `partner` | Health + `partner_tasks` table |
| `services/commission-payout` | Node.js (TS) | 9104 | `commission` | Health + `commission_plans` table |
| `services/agent-office-ops` | Go | 9105 | `agentops` | Health + `agents` table |

The design is in [docs/superpowers/specs/2026-12-13-brokerflow-nexus-design.md](docs/superpowers/specs/2026-12-13-brokerflow-nexus-design.md).
The SRS edits are in [docs/srs-changes.md](docs/srs-changes.md).

## Repository map

| Path | Contents |
|---|---|
| `idl/` | Thrift IDL, the source of truth for service contracts |
| `packages/contracts-{go,py,ts}` | Generated Thrift code (`pnpm codegen`; committed, checked for drift in CI) |
| `packages/platform-{go,py,ts}` | Shared service plumbing: Thrift-over-HTTP server, probes, JSON logs, Datadog tracing, DB and migrations |
| `services/*` | The five domain services, each with `migrations/`, `Containerfile` and `service.yaml` |
| `apps/gateway` | APIv3 gateway |
| `apps/bff` | Web BFF, which also serves the built web app |
| `apps/web` | React + Vite web app |
| `e2e/` | Cypress tests against the running stack |
| `deploy/podman/` | `compose.yaml`, Postgres bootstrap, `.env.example` |
| `deploy/platform/` | Service descriptor JSON Schema (Nimbus/AppDomain-ready) |
| `tools/` | Codegen, env generator, descriptor validator, coverage and format gates |

## Commands

| Command | What it does |
|---|---|
| `pnpm build` | Build every package (Turborepo) |
| `pnpm test` | Unit + integration tests with the 70% line coverage gate |
| `pnpm lint` | `go vet` + gofmt, ruff, eslint + `tsc --noEmit` |
| `pnpm codegen` | Regenerate Go/Python/TypeScript code from `idl/` (runs the Thrift compiler in a container) |
| `pnpm validate:descriptors` | Validate every `service.yaml` |
| `pnpm test:tools` | Tests for the repo tooling |
| `pnpm stack:up` / `stack:down` / `stack:reset` | Start, stop, or stop and wipe the Podman stack |
| `pnpm stack:ps` / `stack:logs` | Container health / follow logs |
| `pnpm --filter @brokerflow/e2e run e2e` | Cypress against http://127.0.0.1:8080 (run `pnpm --filter @brokerflow/e2e exec cypress install` once) |

Integration tests need a Postgres. Set `TEST_DATABASE_URL` to an admin connection string. The tests
create and drop their own schemas. Without it, those tests are skipped.

Local toolchain for running tests outside containers: Go 1.27, Python 3.12 with uv 0.13, Node.js 22.
Run `uv sync --all-packages` once for the Python workspace.
