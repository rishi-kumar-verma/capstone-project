# ADR-003: Gateway and web server (BFF)

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The browser needs a session-based API shaped for its screens; other clients (tests, partners later)
need a stable REST API. Inside, services speak Thrift (ADR-002). Authorization must be enforced once,
consistently, before any service is called.

## Decision

- **Gateway** (`platform/gateway`, Node.js + Koa, port 8081): REST and JSON at `/api/v3`, Thrift
  inside.
  - Validates every body with the Zod schemas in `contracts/api` (`@brokerflow/api-contracts`).
  - Translates JSON to Thrift and back.
  - Maps Thrift exceptions to HTTP: `ValidationError` → 400 with field errors, `NotFound` → 404,
    `Conflict` → 409.
- **Authorization at the gateway.**
  - It verifies the access token (ADR-004) and checks the route's permission in
    `platform/security/permissions.json`.
  - It passes the caller as `RequestContext` (user, role, email, scope, correlation id) to the service.
  - Services enforce data scope, such as an agent's own transactions.
- **Web server** (`apps/web-server`, Node.js + Koa, port 8080), the BFF:
  - serves the built React app (`apps/web-hydra`);
  - holds the server-side session;
  - proxies `/bff/api/*` to the gateway with the session's access token, refreshing it when needed;
  - exposes feature flags and the session view (`/bff/session`).
  The browser never sees a token.
- **One edge per audience.** Only the web server and the gateway publish ports; services stay inside
  the network.

## Alternatives considered

- **Browser calls the gateway with tokens.** One hop fewer, but tokens in browser storage are exposed
  to XSS, and refresh logic moves into the client.
- **Authorization in each service.** Defence in depth, but six implementations of one matrix drift;
  services keep only data-scope checks, which need their own data.
- **An off-the-shelf API gateway** (Kong, Envoy). Strong for routing and rate limits, but JSON↔Thrift
  translation and the permission matrix would still need custom plugins.

## Consequences

- The permission matrix is data, tested route by route in the gateway's and the integration suites.
- The web server can shape responses for screens without changing the public API.
- The gateway is a single point of policy; it is stateless apart from Redis (refresh tokens) and
  scales horizontally.
