# ADR-002: Thrift contracts, code generation and compatibility

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Services in Go, Python and Node.js call each other and are called by the gateway. The contracts must be
the same in all three languages, checked by machines, and safe to change while older callers are still
running.

## Decision

- **Contract first.** The Thrift IDL in `contracts/thrift/` is the source of truth. `common.thrift`
  holds shared types (`RequestContext`, paging, `HealthService`, the exceptions); each service has one
  file and extends `HealthService`.
- **Transport.** Thrift binary protocol over HTTP: `POST /thrift` on each service. HTTP keeps probes,
  tracing, request ids and proxies simple.
- **Pinned code generation.** `npm run codegen` runs Apache Thrift 0.25.0 in a container built from a
  checksum-verified source release (`tools/thrift/Containerfile`), so every machine generates the same
  code. It writes `contracts/go`, `contracts/python`, `contracts/node` and `contracts/json` (the IDL as
  JSON, for tooling).
- **Generated code is committed.** Builds need no compiler, and reviews show what changed. CI
  regenerates and fails on any difference.
- **Compatibility rules** (`tests/contract/src/compat.ts`), checked against `origin/main`:
  - no removed or retyped fields, no field made required, no new required field;
  - no removed or renumbered enum values;
  - no removed services or methods, no changed arguments or return types;
  - adding or removing a declared exception is allowed; renaming a field (same key and type) is
    only a warning.
- **Conformance.** `tests/contract` calls every function of every running service with arguments built
  from the IDL; a reply or a declared exception passes, an application or transport error fails.

## Alternatives considered

- **gRPC and Protocol Buffers.** Comparable tooling, but the doc names Thrift, and HTTP/2-only
  transport complicates the plain-HTTP gateway and probes.
- **REST and OpenAPI between services.** Readable, but contracts drift unless generated both ways, and
  typed clients in three languages need more tooling.
- **Generating at build time, not committing.** Smaller diffs, but every build would need the
  compiler, and reviewers would not see generated changes.

## Consequences

- A contract change is one IDL edit plus `npm run codegen`, reviewed as one commit.
- Breaking changes fail CI before they reach a running caller; fields are added as `optional`.
- The JSON form lets tests read the baseline IDL with `git show` instead of a compiler.
