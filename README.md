# BrokerFlow Nexus

BrokerFlow Nexus turns an accepted offer into a controlled, auditable transaction through closing and
commission payout. It is a polyglot monorepo: six domain services in **Go, Python and Node.js**, Thrift
contracts, a Koa gateway and web server, a React web app, and a **Podman** stack with OpenTelemetry,
Jaeger, Prometheus and Grafana. There is no Java.

An agent lists a property and accepts an offer. A coordinator opens the transaction, which gets six
milestones, each on track, at risk, overdue or complete. The coordinator follows the milestones, the
documents and the tasks of outside partners until the sale closes and the listing is sold. Finance then
works out the commission, a managing broker approves it, and Finance pays it out. A dashboard charts
transactions by status and milestones by health. Showings and teams are not built yet.

## What is where

```text
capstone-project/
├── apps/                  What the user sees
│   ├── web-hydra/           The website (React)
│   └── web-server/          Serves the website, handles sign-in
├── services/              The business logic, one folder per job
│   ├── transaction-go/      Deals, milestones and deadlines
│   ├── property-go/         Properties, listings and offers
│   ├── backoffice-go/       Agents, licenses and offices
│   ├── compliance-node/     Documents and reviews, and the audit trail
│   ├── commission-node/     Commission plans, splits and payouts
│   └── partner-python/      Tasks for outside partners, and their deadlines
├── platform/              Shared by all services
│   ├── gateway/             The single entry point to the services
│   ├── security/            Passwords, tokens and permissions
│   └── observability/       What every service needs: start-up, logs, traces, health checks, database
├── contracts/             How the parts talk to each other
├── tests/                 Tests of the whole system
├── deploy/                Settings for running it
├── docs/                  Guides and decisions
├── tools/                 Helper scripts
├── compose.yaml           Starts everything
└── .env.example           The settings to copy to .env
```

**A request goes:** website → web server → gateway → service → database.

Every folder here has a short README that says what it does, which file to open first, how to run and test it, and
what it talks to: [web-hydra](apps/web-hydra/README.md), [web-server](apps/web-server/README.md),
[transaction-go](services/transaction-go/README.md), [property-go](services/property-go/README.md),
[backoffice-go](services/backoffice-go/README.md), [compliance-node](services/compliance-node/README.md),
[commission-node](services/commission-node/README.md), [partner-python](services/partner-python/README.md),
[gateway](platform/gateway/README.md), [security](platform/security/README.md),
[observability](platform/observability/README.md), [contracts](contracts/README.md), [tests](tests/README.md),
[deploy](deploy/README.md), [docs](docs/README.md) and [tools](tools/README.md).

## Quick start

Prerequisites: Node.js 22+ (npm 10), Podman 5 with a running machine
(`podman machine start`) and Docker Compose v2+ as its compose provider (`podman compose version`;
on Windows, `winget install Docker.DockerCompose`). The Python `podman-compose` cannot build this stack on
Windows. On a company network, see the runbook's [Company networks](docs/runbook.md#company-networks).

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

To walk through the demo, see the runbook: [steps 1–7](docs/runbook.md#demo-steps-17), from onboarding an agent to
opening a transaction, [step 9](docs/runbook.md#demo-step-9), its partner tasks,
[steps 10–13](docs/runbook.md#demo-steps-1013), from its documents to an approved compliance file,
[step 14](docs/runbook.md#demo-step-14), closing the sale, and
[steps 15–17](docs/runbook.md#demo-steps-1517), its commission and payouts.

See [docs/runbook.md](docs/runbook.md) for operations and troubleshooting.

## URLs

| URL | What |
|---|---|
| http://127.0.0.1:8080 | Web app, served by the web server |
| http://127.0.0.1:5173 | Web app with hot reload (`npm run dev`) |
| http://127.0.0.1:8081/api/v3 | Gateway REST API |
| http://127.0.0.1:3000 | Grafana: the **BrokerFlow services** dashboard, with its Audit trail row |
| http://127.0.0.1:16686 | Jaeger: traces |
| http://127.0.0.1:9090 | Prometheus |
| http://127.0.0.1:9001 | MinIO console |

Every port binds to `127.0.0.1` and can be changed in `.env`.

## Demo users

All seven share the password stored as `DEMO_USER_PASSWORD` in `.env`.

| Username | Role | Can do |
|---|---|---|
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones and close the sale; upload documents, generate the checklist, record signatures; assign and update partner tasks; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent, and upload their documents; register, publish and take offers on their own listings; see the commission on their own listings' sales |
| `compliance` | Compliance reviewer | Read all transactions; accept or reject documents and approve the file (Compliance reviews); Audit log |
| `finance` | Finance | Read all transactions; calculate commissions, submit them for approval, generate payouts and mark them paid (Commissions) |
| `office` | Office manager | Read all transactions; onboard agents and correct licenses; all listings; Partner tasks; System status |
| `broker` | Managing broker | Read all transactions; verify or reject licenses; all listings; Partner tasks; approve or reject commissions, add commission plans; System status; Audit log |
| `admin` | Administrator | Read all transactions, agents and listings; Partner tasks; Commissions; System status; Audit log |

## Architecture

```
browser ──► web server (Koa BFF, :8080) ──► gateway (Koa, :8081, /api/v3) ──Thrift/HTTP──► services ──► Postgres
            session in Redis, flags,         JWT, permission matrix,                         one schema each
            serves web-hydra                 JSON ↔ Thrift, audit log                        (+ MinIO, compliance)

every process ──OTLP──► OpenTelemetry Collector ──► Jaeger (traces), Prometheus (metrics) ──► Grafana
```

| Service | Language | Port | Schema | Owns |
|---|---|---|---|---|
| `services/transaction-go` | Go | 9101 | `transactions` | Transactions, parties, milestone template, health rules, transitions, closing, stats |
| `services/compliance-node` | Node.js | 9102 | `compliance` | Health (database + MinIO documents bucket); documents, checklists, reviews, audit events (append-only audit trail) |
| `services/partner-python` | Python (FastAPI) | 9103 | `partner` | Health, OpenAPI at `/docs`; partner tasks (assign, update, deadlines) and status history |
| `services/commission-node` | Node.js | 9104 | `commission` | Health; commission plans, calculations (maker-checker) and payouts |
| `services/backoffice-go` | Go | 9105 | `backoffice` | Health; offices, agents, licenses (onboard, verify, reject, correct); teams are not built yet |
| `services/property-go` | Go | 9106 | `property` | Health; properties, listings (draft, publish, sold), offers (record, accept, reject); showings are not built yet |

Decisions are recorded in [docs/adr](docs/adr):

1. [service boundaries](docs/adr/ADR-001-service-boundaries.md)
2. [Thrift contracts](docs/adr/ADR-002-thrift-contracts.md)
3. [gateway and BFF](docs/adr/ADR-003-gateway-and-bff.md)
4. [authentication and authorization](docs/adr/ADR-004-authentication-and-authorization.md)
5. [idempotency, retries and timeouts](docs/adr/ADR-005-idempotency-retries-timeouts.md)
6. [local stack](docs/adr/ADR-006-local-stack.md)
7. [Kubernetes](docs/adr/ADR-007-kubernetes-deployment.md)
8. [observability](docs/adr/ADR-008-observability.md)
9. [audit trail through a transactional outbox](docs/adr/ADR-009-audit-trail-outbox.md)
10. [agents, listings and reads between services](docs/adr/ADR-010-agents-listings-cross-service-reads.md)
11. [documents through the gateway](docs/adr/ADR-011-documents-through-the-gateway.md)
12. [running without containers](docs/adr/ADR-012-running-without-containers.md)
13. [closing a sale](docs/adr/ADR-013-closing-a-sale.md)
14. [commission and payouts](docs/adr/ADR-014-commission-and-payouts.md)

The requirements are in [docs/requirements/brokerflow-nexus.md](docs/requirements/brokerflow-nexus.md). The design is in
[docs/BrokerFlow-HLD.docx](docs/BrokerFlow-HLD.docx) (high level) and [docs/BrokerFlow-LLD.docx](docs/BrokerFlow-LLD.docx)
(details), and the whole flow in simple words in [docs/BrokerFlow-How-It-Works.docx](docs/BrokerFlow-How-It-Works.docx).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | web-hydra with hot reload on http://127.0.0.1:5173 (the stack must be up) |
| `npm run build` | Build every package (Turborepo) |
| `npm test` | Unit, container and static contract tests with the coverage gates |
| `npm run lint` | ESLint with security rules and `tsc`; `go vet`, gofmt and gosec; ruff with bandit rules |
| `npm run codegen` | Regenerate code from `contracts/thrift/` (runs the Thrift compiler in a container) |
| `npm run validate:descriptors` / `npm run test:tools` | Validate every `service.yaml` / test the repo tooling |
| `npm run stack:up` / `stack:down` / `stack:reset` | Build and start, stop, or stop and wipe the stack |
| `npm run stack:ps` / `stack:logs` | Container health / follow logs |
| `npm run local:setup` / `npm run local` | Prepare the installed Postgres once / run the app without containers ([below](#running-without-containers)) |
| `npm run env:generate` | Write `.env` with random secrets instead of the dev-only defaults |
| `npm run test:integration` | API tests against the running stack, on the ports in `.env` |
| `npm run test:contract` | IDL compatibility, then conformance inside the compose network |
| `npm run e2e -w @brokerflow/tests-cypress` | Cypress against the running stack, on `WEB_PORT` in `.env` (`npx cypress install` once) |
| `node tools/build-images.mjs` | Build every image compose builds (`--engine buildah` in CI) |

Database, Redis and MinIO tests start their own containers with Testcontainers, so the Podman
machine must be running (`podman machine start`). To skip them, set `SKIP_CONTAINER_TESTS=true`; the
coverage gates then leave out the files only those tests reach. CI always runs them. Gates: 80% line
coverage per package, 90% for critical logic (`platform/security`, `services/transaction-go/internal/domain`, the Go kit's `audit` package).

Local toolchain for running tests outside containers: Go 1.27, Python 3.12 with uv 0.13, Node.js 22.
Run `uv sync --all-packages` once for the Python workspace.

## Running one container at a time

`npm run stack:up` starts everything. To work with a single container, use its name in the
[compose file](compose.yaml) with `podman compose`, from the repository root (shown here for `gateway`):

| To | Run |
|---|---|
| Start it, and whatever it needs | `podman compose up -d --wait gateway` |
| Start only it, with what it needs already running | `podman compose up -d --no-deps --wait gateway` |
| Rebuild it after a code change | `podman compose up -d --build --wait gateway` |
| Restart it | `podman compose restart gateway` |
| Stop it / start it again | `podman compose stop gateway` / `podman compose start gateway` |
| Follow its logs | `podman compose logs -f gateway` |
| See whether it is healthy | `podman ps --filter name=gateway` (look for `(healthy)`) |

To start the whole stack one container at a time, use `--no-deps` in this order:

| Step | Containers | Need | Reachable at |
|---|---|---|---|
| 1 | `postgres`, `redis`, `minio` | nothing | MinIO console: http://127.0.0.1:9001 |
| 2 | `minio-init` | `minio` | creates the documents bucket, then exits; start it without `-d --wait` |
| 3 | `transaction-go`, `property-go`, `backoffice-go`, `partner-python`, `commission-node` | `postgres` | only from other containers, on the ports above |
| 4 | `compliance-node` | `postgres`, `minio-init` | only from other containers |
| 5 | `gateway` | `redis`, the six services | http://127.0.0.1:8081/healthz |
| 6 | `web-server` | `redis`, `gateway` | http://127.0.0.1:8080 |
| Any time | `jaeger`, then `otel-collector` | `otel-collector` needs `jaeger` | http://127.0.0.1:16686 |
| Any time | `prometheus`, then `grafana` | `grafana` needs `prometheus` | http://127.0.0.1:9090, http://127.0.0.1:3000 |

`podman compose up -d --wait web-server` starts steps 1–6. The app runs without the observability
containers; `podman compose up -d --wait grafana otel-collector` adds all four. After restarting a
container, the others reconnect on their own.

## Running without containers

The app can also run as ordinary programs, with no Podman ([ADR-012](docs/adr/ADR-012-running-without-containers.md)).
It needs Node.js 22, Go 1.27, uv 0.13 (Python 3.12), and Postgres 15 or later running on this computer.

1. Install the packages, and create `.env` at the repository root if you have none yet. It is the same file the
   containers use.

   ```sh
   npm install
   npm run env:generate   # random secrets; or: cp .env.example .env
   ```

2. Put `psql` on the PATH. The Windows installer for Postgres doesn't. In PowerShell, for this window only (use your
   Postgres version's folder):

   ```powershell
   $env:Path = "C:\Program Files\PostgreSQL\15\bin;$env:Path"
   ```

3. Once per computer, create the `brokerflow` database and the six service roles. psql asks for the password of the
   `postgres` user. Run it again after changing a password in `.env`.

   ```sh
   npm run local:setup
   ```

4. Start the app. It builds everything, starts the eight processes, and prints
   `BrokerFlow is running: http://127.0.0.1:8080` once all of them are ready.

   ```sh
   npm run local
   ```

5. Open http://127.0.0.1:8080 and sign in as `coordinator`, or another of the [demo users](#demo-users). The password
   is `DEMO_USER_PASSWORD` in `.env`.

6. Press Ctrl+C in that window to stop all eight. Each service's log is in `.local/logs/<service>.log`.

| Left out | Instead |
|---|---|
| Redis | Sessions and refresh tokens are kept in memory: sign in again after a restart |
| MinIO | Documents are kept in `.local/documents` |
| Jaeger, Prometheus, Grafana and the collector | No traces or metrics |

Postgres somewhere else: set `PGHOST` and `PGPORT` for both `npm run local` and `npm run local:setup`, and `PGUSER`
for setup. The services connect without TLS, so the server must accept connections without it. Ports 9101–9106, `WEB_PORT` and
`GATEWAY_PORT` must be free on 127.0.0.1, so stop the container stack first (`npm run stack:down`). To use other ports
for the web server or the gateway, set `WEB_PORT` or `GATEWAY_PORT` in `.env` or in the environment (a value in the
environment wins, as it does for the containers).
