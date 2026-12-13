# SRS changes for BrokerFlow Nexus

Replacement wording for the SRS. Paste each "New text" into the named section of the Word document.
Everything not listed here stays as it is, including section 1.5 (Out of Scope).

Three requirements drive the changes:

1. Java is removed from the technology stack.
2. The whole system lives in one monorepo.
3. The runtime is Podman.

## 1.3 Objectives

**Bullet 1.** Replace "Go, Java/Spring Boot, Python, and Node.js" with:

> Build 5 bounded modules/services using Go, Python, and Node.js.

**Bullet 5.** Replace the Docker/Kubernetes wording with:

> Achieve repeatable local deployment from a single monorepo using Podman (podman compose), with
> optional Nimbus/AppDomain adapters.

## 2.3 Assumptions

Add:

> All services, contracts, user interface, deployment files and tests live in one monorepo, built
> with pnpm workspaces and Turborepo, a Go workspace and a uv workspace.

## 3.1 Logical Architecture

| Row | New text |
|---|---|
| Services | Go + Python + Node.js |
| Runtime | Podman (podman compose). The same compose file also runs under `docker compose`. |
| Observability | OpenTelemetry to Jaeger, Prometheus and Grafana (requirements doc; replaced the first pass's Datadog) |

## 3.2 Service Decomposition

| # | Service | Language | Change |
|---|---|---|---|
| 1 | Deal Orchestrator | Go | unchanged |
| 2 | Compliance & Documents | Python | was Java / Spring Boot |
| 3 | Partner Coordination | Python | unchanged |
| 4 | Commission & Payout | Node.js (TypeScript) | unchanged |
| 5 | Agent & Office Operations | Go | **assumption**: this row was not visible in the copy of the SRS used |

If the original row 5 names a different service or language, update row 5 and
`docs/superpowers/specs/2026-12-13-brokerflow-nexus-design.md` §4 together.

## Interpretations (no SRS text change)

These terms had no definition in the available pages. The project reads them as follows:

| SRS term | Implemented as |
|---|---|
| Hydra-style React app | A Vite + React 19 single-page app (`apps/web`) served by the BFF |
| APIv3-style gateway | A Koa gateway exposing `/api/v3` JSON routes and calling services over Thrift (`apps/gateway`) |
| Nimbus/AppDomain manifests and interfaces | A neutral `service.yaml` per deployable unit, checked against `deploy/platform/service-descriptor.schema.json`, for a future adapter to map to the real manifest format |
