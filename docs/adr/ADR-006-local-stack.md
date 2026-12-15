# ADR-006: Local stack with Podman compose

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The doc's quick start is four commands: copy the env file, `podman compose up -d --wait`,
`npm install`, `npm run dev`. Developers use Windows, macOS and Linux, often rootless Podman. The
stack must be safe by default even though it ships known development credentials.

## Decision

- **One compose file at the repository root** (`compose.yaml`, project name `brokerflow`). It holds
  15 long-running containers plus a one-shot `minio-init`:
  - data: Postgres 16, Redis 7, MinIO;
  - observability: OpenTelemetry Collector, Jaeger, Prometheus, Grafana (ADR-008);
  - the six services, the gateway and the web server.
  It works with `podman compose` and `docker compose`. `npm run stack:up` adds `--build` and a
  10-minute wait.
- **Settings in `.env`, copied from `.env.example`.**
  - Every secret there starts with `dev-only-`; the gateway and web server refuse those values when
    `APP_ENV=production` (ADR-004).
  - `npm run env:generate` writes random values instead.
  - `.env` is git-ignored and excluded from image builds.
- **Safe defaults.**
  - Host ports bind to `127.0.0.1` only, each configurable.
  - Every container runs as a non-root user.
  - Redis requires a password, read from the environment rather than the command line.
  - Images are pinned to exact versions.
- **Readiness.** `--wait` returns when every container with a healthcheck is healthy. The services
  start after Postgres is healthy. `compliance-node` starts after `minio-init` has created the
  documents bucket. The Collector starts after Jaeger.
- **Image choices.**
  - Every image comes from Docker Hub (`tools/base-images.test.mjs` checks it): a company network blocked
    `cgr.dev` and `gcr.io`. The Go services run from `scratch`, since their static binaries need only CA
    certificates.
  - MinIO's own images (`quay.io/minio`, `docker.io/minio`) no longer allow anonymous pulls, and
    Chainguard's MinIO server fails as non-root under rootless Podman. The stack uses Bitnami's
    archived build (`bitnamilegacy/minio`, runs as uid 1001). `minio-init` runs the `mc` client from
    the same image; it used Chainguard's client until a company network blocked `cgr.dev`.
  - The Collector image is distroless, so compose has no healthcheck for it; its `health_check`
    extension (port 13133) is there for Kubernetes probes.
- **Tests use the same images**, through Testcontainers, for Postgres, Redis and MinIO.

## Alternatives considered

- **Docker Desktop only.** Familiar, but licensing and the doc both point to Podman; compose files
  stay compatible with both.
- **Kubernetes locally (kind, minikube).** Closer to production, but slower and heavier for the
  everyday loop; ADR-007 covers Kubernetes.
- **Several compose files (data, observability, apps).** Smaller files, but the doc's single
  `up` command and dependency ordering are simpler with one file.

## Consequences

- A new developer runs the stack in minutes; the first build takes several more.
- The machine needs about 4 CPUs and 6 GB of memory for the full stack.
- Bitnami's archived MinIO image gets no further updates; replace it once an official image can be
  pulled anonymously again, or mirror one.
- CI runs the same file against rootful Podman through its Docker-compatible API.
