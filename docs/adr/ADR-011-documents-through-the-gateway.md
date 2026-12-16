# ADR-011: Documents through the gateway

- **Status:** Accepted
- **Date:** 2026-12-16

## Context

Demo steps 10–13 of the requirements doc collect a transaction's documents, have them signed, and review them.
The files are contracts, disclosures and loan papers: private, up to 10 MB each, and only as trustworthy as the
person who uploads them.

MinIO can hand out presigned links, so that a browser sends and fetches files without passing through the
services. That would need MinIO's API open to the browser, a second way in beside the gateway's permission
matrix, and a check afterwards of what really arrived.

## Decision

- **Files travel the same way as everything else.** Browser → web server → gateway → compliance-node (Thrift
  `binary`) → MinIO, and back. MinIO's API stays inside the compose network. Every upload and download passes the
  session, the token, the permission matrix and the agent's own scope.
- **An upload's body is the file itself.**
  - `POST /api/v3/transactions/{id}/documents?item=loan_approval`, with the file's type as `Content-Type`.
  - The web server refuses changes that aren't JSON, because another site's form can't send JSON. This route also
    takes `application/pdf`, `image/png` and `image/jpeg`, which such a form can't send either. It refuses
    `multipart/form-data`, which a form can send.
  - The file's name travels percent-encoded in the `X-File-Name` header. Names can hold personal details, and
    URLs end up in logs and traces.
- **10 MB at most, checked at each hop.** The web server and the gateway check who is asking before they read the
  body, and stop reading above the limit. compliance-node's Thrift server stops at 11 MB: the file plus its
  envelope.
- **The bytes decide the type.** compliance-node stores a file as PDF, PNG or JPEG by its first bytes, never by
  its name or the type the browser sent. Downloads carry that type and `X-Content-Type-Options: nosniff`, so a
  browser never runs an upload as a page.
- **An object before its row.**
  - compliance-node stores the object in MinIO, then adds its row in Postgres. No row ever names a missing object.
  - When the row is refused or fails, the object is removed. If nobody can tell whether the row was saved, the
    object stays.
- **Versions, never overwrites.** Each upload is a new version with its own object. The same bytes as the latest
  version (SHA-256) add nothing, so an upload is safe to repeat without an `Idempotency-Key`.
- **One change at a time per transaction.** Every change takes a Postgres advisory lock on the transaction's id,
  reads the whole file, runs a pure rule on it, and writes the change and its audit event together.
- **compliance-node asks transaction-go before every change,** as in ADR-010: whether the caller may see the
  transaction, whether it is active, and who its parties are.

## Alternatives considered

- **Presigned MinIO links.** They take the bytes off the services, which matters for files of hundreds of
  megabytes. They also bypass the permission matrix, and a file's type and size are known only after it arrives.
- **`multipart/form-data`.** Familiar, but it reopens the cross-site request that the JSON rule closes, and it
  needs a parser.
- **Files in Postgres.** One transaction for the file and its row, but larger backups, and the requirements doc
  asks for object storage.

## Consequences

- The web server, the gateway and compliance-node each hold a whole file in memory while it passes, and need more
  than its size for that: up to about 40 MB for a 10 MB file, per upload or download. A download is read whole in the
  web server too, within its 30 s limit for the gateway, and only then sent: a slow browser must not run into a limit
  meant for the gateway. That fits an office's use. Larger files or many at once would need streaming or presigned
  links.
- File calls get longer time limits than the rest (ADR-005).
- Uploads and downloads need MinIO and compliance-node. Every change also needs transaction-go. Each refusal names
  what is missing, and nothing is half saved.
- A crash between storing an object and adding its row leaves an object that no row names. It can't be opened and
  does no harm; nothing cleans it up yet.
