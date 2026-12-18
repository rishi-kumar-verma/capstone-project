# ADR-012: Running without containers

- **Status:** Accepted
- **Date:** 2026-12-18

## Context

The app runs as sixteen containers under Podman: its eight processes, plus Postgres, Redis, MinIO (and a job that
creates its bucket), and four for monitoring. Where Podman can't run, or runs slowly, nothing runs at all: a
company laptop without virtualisation rights, or a computer short of memory.

Every process already takes its settings from the environment. Redis is already optional in development: without
`REDIS_URL`, the web server keeps sessions and the gateway keeps refresh tokens in memory. Telemetry is already
off without `OTEL_EXPORTER_OTLP_ENDPOINT`. Only Postgres and the document store are needed.

## Decision

- **`npm run local` runs the eight processes as ordinary programs**, on `127.0.0.1`, against a Postgres installed
  on the computer (15 or later). `npm run local:setup` prepares that Postgres once: the `brokerflow` database and
  the six roles and schemas that `deploy/podman/postgres/init.sh` creates for the containers.
- **Two changes in the services, both off unless set:**
  - `HOST`: the address to listen on, in the Node, Go and Python kits. Unset, every interface, as before.
  - `DOCUMENTS_DIR`: compliance-node keeps documents in this folder instead of MinIO.
- **The launcher is a plain Node script** (`tools/local.mjs`), with no new packages. It builds, starts the
  services in three layers (domain services, gateway, web server), waits for each layer's `/readyz`, prefixes
  every log line with its service's name, and stops everything on Ctrl+C or when any service exits.
- **Containers stay the reference.** CI, Kubernetes and `npm run stack:up` use them unchanged.

## Alternatives considered

- **Turborepo `dev` tasks, or a package such as `concurrently`:** no start order or readiness, and the Go and
  Python services would need wrappers.
- **Installing Redis and MinIO too:** Redis has no supported Windows build, and the app already runs without
  both in development.
- **An in-process Postgres (PGlite, pg-mem):** the Go and Python services need a real server.
- **A Procfile runner (foreman, honcho):** another tool to install, and no start order either.

## Consequences

- No Redis: sessions and refresh tokens live in memory, so users sign in again after a restart.
- No MinIO: documents live in `.local/documents`. The MinIO code is exercised only in containers and tests.
- No telemetry: the integration tests that read traces from Jaeger don't apply to a local run.
- Postgres 15 locally, 16 in containers and CI: while local runs are supported, migrations keep to what 15 has.
  Sorting of text may follow the computer's locale.
- Setup creates six roles in the installed Postgres. Role names are shared by all its databases, so a role there
  already named `transactions`, `compliance`, `partner`, `commission`, `backoffice` or `property` gets the password
  from `.env` and the right to log in (`ALTER ROLE … WITH LOGIN`). Setup sets each role's `search_path` only in
  database `brokerflow`, so the role's settings in other databases are untouched.
- Tested on Windows only. The launcher is plain Node and should work on Linux and macOS.
