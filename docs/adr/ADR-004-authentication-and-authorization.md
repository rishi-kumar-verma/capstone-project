# ADR-004: Authentication, sessions and authorization

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The doc asks for short-lived access tokens, rotating refresh tokens with reuse detection, server-side
sessions, a role-based permission matrix with resource scope, and an audit trail. Seven roles use the
system: coordinator, agent, compliance, finance, office manager, managing broker, admin.

## Decision

- **Access tokens:** JWT signed with HS256 (`JWT_SECRET`, 32+ characters), 15 minutes, carrying user
  id, role and email. Verified on every gateway request; the role must be one of the seven.
- **Refresh tokens:**
  - Opaque random values, stored hashed in Redis (`RedisRefreshStore`), grouped in families.
  - Each refresh rotates the token.
  - Presenting a rotated token again is reuse: the whole family is revoked, which signs out the
    legitimate holder too.
  - Logout revokes the family. Families live at most 8 hours.
- **Sessions:**
  - The web server keeps the session in Redis.
  - The cookie holds only the session id: `HttpOnly` and `SameSite=Strict`, plus `Secure` with
    `COOKIE_SECURE=true` (the local stack serves plain HTTP, so it is off there).
  - Idle timeout is 30 minutes (rolling); absolute limit is 8 hours.
  - Once a session has ended, a request still in flight cannot write it back or send its cookie again.
  - State-changing `/bff` calls must be JSON, a CSRF guard alongside `SameSite`.
- **Passwords:** scrypt with a random salt, bounded parameters, timing-safe comparison. The seven demo
  users share `DEMO_USER_PASSWORD` (development only).
- **Permissions:**
  - `permissions.json` maps each permission to the roles that hold it and their scope, `all` or
    `own`.
  - Agents read and create only transactions that name them as buyer's or listing agent, matched by
    email; another agent's transaction answers 404.
  - Lookups match own properties only.
- **Audit:** the gateway writes one JSON line per protected action: actor, role, action, resource,
  outcome (`success`, `denied`, `failure`), correlation id and request id.
- **Production guard:** with `APP_ENV=production` the gateway and web server refuse to start while any
  secret still holds a `dev-only-` value from `.env.example`, and name the variables.

## Alternatives considered

- **Long-lived access tokens only.** Simpler, but a leaked token stays valid; revocation needs a
  blocklist anyway.
- **Sessions only, no tokens to the gateway.** Fine for the browser, but the gateway also serves
  non-browser clients and must stay stateless per request.
- **An external identity provider** (Keycloak, Auth0). The right production step, and the token
  format stays compatible; a self-contained demo needs no external dependency.
- **Asymmetric signing (RS256/EdDSA).** Needed once other parties verify tokens; today only the
  gateway issues and verifies them.

## Consequences

- A stolen refresh token is useful at most once before reuse detection signs everyone out of that
  family.
- Redis is required in production for both sessions and refresh tokens (enforced at startup).
- Any deployment behind HTTPS must set `COOKIE_SECURE=true`; the startup guard does not check it yet.
- Adding a role or permission is a data change plus tests generated from the matrix.
