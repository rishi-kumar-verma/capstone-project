# ADR-001: Service boundaries and data ownership

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

BrokerFlow Nexus coordinates a real-estate transaction from the accepted offer to commission payout.
The requirements doc (`docs/requirements/brokerflow-nexus.md`) names the domains: the transaction and
its milestones, compliance documents and reviews, the outside partners (title, escrow, lender,
inspector), commissions, the brokerage's own back office, and the property with its listings. The
first pass had five services and a combined compliance service in Python; the doc calls for six, with
compliance in Node.js and a property service.

The services must be buildable and testable alone, owned by different teams, and deployable to
Kubernetes later (ADR-007) without untangling shared tables.

## Decision

Six domain services, one per domain, each owning its data:

| Service | Language | Port | Owns |
|---|---|---|---|
| `transaction-go` | Go | 9101 | transactions, parties, milestones (template, health, transitions) |
| `compliance-node` | Node.js | 9102 | documents (files in MinIO), checklists, reviews, audit events |
| `partner-python` | Python (FastAPI) | 9103 | partner tasks and their status history |
| `commission-node` | Node.js | 9104 | commission plans, calculations (maker-checker), payouts |
| `backoffice-go` | Go | 9105 | offices, teams, agents, licenses |
| `property-go` | Go | 9106 | properties, listings, showings, offers |

- **Schema per service.** One Postgres 16 instance locally, one schema per service. Each service has
  its own login role that owns its schema, with `search_path` set to it; `PUBLIC` loses its default
  rights (`deploy/podman/postgres/init.sh`). A service cannot read another's tables.
- **No cross-schema access.** A service that needs another's data calls it over Thrift (ADR-002).
  There are no foreign keys, views or joins across schemas.
- **Migrations travel with the service** (`services/<name>/migrations/`) and run at startup.
- Every service exposes `/healthz`, `/readyz` (its dependencies) and `/thrift`, and is described by a
  `service.yaml` descriptor (`deploy/descriptors/`).

## Alternatives considered

- **A database per service.** The strongest isolation, but six Postgres containers locally for no
  practical gain; schema-per-service gives the same ownership rule and can split later by changing
  `DATABASE_URL`.
- **One shared schema.** Simplest to query, but every table becomes everyone's contract, and the
  services could no longer be released independently.
- **Fewer, larger services** (for example compliance inside the transaction service). Fewer moving
  parts, but it mixes teams and release cycles the doc keeps apart.

## Consequences

- Each service can be tested with its own throwaway Postgres (Testcontainers) and migrated alone.
- Reporting across domains needs APIs (or events, later), not SQL joins.
- Data that looks shared (an agent's email on a party) is copied by value; the owner of the master
  record is the back office.
- Moving to separate databases in Kubernetes changes configuration only.
