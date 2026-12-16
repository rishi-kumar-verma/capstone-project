# Phase 2, Slice 3a: Documents and Compliance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Demo steps 10–13 work end to end. The coordinator (or the agent, on their own transactions) uploads a transaction's documents. The coordinator generates the compliance checklist and records the signatures. The compliance reviewer accepts or rejects each item, then approves the file. Every step is in the audit trail.

**Architecture:** compliance-node owns the documents, checklist, signatures and reviews. Its rules are pure functions in `src/domain/`: each takes the file as it stands and answers the change to make, nothing (a repeat), or a refusal. One store method runs a rule inside a database transaction that holds a lock on the transaction's id, writes the change, the checklist's counts and the audit event, and answers with the new file.

Files travel browser → web server → gateway → compliance-node (Thrift `binary`) → MinIO (ADR-011). The upload's body is the file itself. compliance-node reads the transaction from transaction-go before every change (ADR-010's pattern). web-hydra gains a Documents & compliance section on the transaction page and a Compliance reviews page.

**Tech Stack:**
- Contracts: Thrift 0.25 (IDL plus `npm run codegen`).
- Services: Node 22, TypeScript 6, Koa 3, pg, minio 8, Zod 4, Jest with ts-jest (ESM).
- Web app: React 19, React Router 8, TanStack Table 9, Tailwind 4, Vitest.
- Tests: Testcontainers (Postgres 16, MinIO) and Cypress 16.

**Spec:** [`docs/plans/2026-12-16-phase-2-slice-3a-documents-and-compliance-design.md`](2026-12-16-phase-2-slice-3a-documents-and-compliance-design.md). Read it before starting; this plan argues from it. "§5" below means a section of the spec.

## Global Constraints

**Workflow**
- Work on branch `feat/phase-2-documents-compliance`, in its worktree `.claude/worktrees/phase-2-documents-compliance`. Run every command from that folder. Never switch branches or commit in the shared checkout above it.
- One commit per task, with files staged by explicit path. Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never use a bare `git stash`: the stash is shared with the other worktrees.
- Before Task 1, run `npm ci` and then `npx turbo run build` once: the worktree has no `node_modules`, and the packages use each other's built files. `npm ci` installs only what `package-lock.json` names.
- No new third-party dependencies.
- Secrets come from the environment only. Never print the values in `.env`.
- The stack listens on `127.0.0.1`, because another process owns `[::]:8080`.

**How to read the steps**
- "Create `path`" gives a whole new file. "Replace `path` with" gives a file's whole new content. "In `path`, replace … with …" gives an exact edit: the first block appears exactly once in the file. "Append to `path`" adds the block at the end, after a blank line.
- Package tests run with `npm test -w <package>`. To run one file: `npm test -w <package> -- <pattern> --coverage=false` (Jest), or `npm exec -w @brokerflow/web-hydra -- vitest run <file>` for the web app (Vitest).

**Tests and contracts**
- Coverage gates are 80% overall in every package, and 90% for critical logic. The critical paths gain `services/compliance-node/src/domain/`.
- Thrift changes are additive. Generated code under `contracts/{go,node,python,json}` comes only from `npm run codegen`; never edit it by hand.
- The generated Node processor decides between a promise handler and a callback handler by the function's parameter count. A handler must declare exactly the parameters its IDL function has: no defaults, no rest parameters.
- Thrift handlers throw only exceptions their IDL function declares. Anything else is logged and answered without its cause.

**Values from the spec, used exactly**
- A file is 1 byte to 10 MB: `10 * 1024 * 1024` bytes. Types: `application/pdf`, `image/png`, `image/jpeg`, decided by the first bytes.
- File names are 1–200 characters; rejection reasons 1–500.
- Thrift request limit on compliance-node: `11 * 1024 * 1024` bytes.
- Time limits: web server → gateway 30 s for files and 10 s otherwise; gateway → compliance-node 25 s for files and 5 s otherwise; compliance-node → MinIO 15 s; compliance-node → transaction-go 2 s.
- Dependency names in errors: `transaction-go` and `document storage`.
- The audit resource is always the transaction: `resourceType` `transaction`, `resourceId` its id.
- File names and contents never go into logs, traces, URLs or audit details.

**Where this plan settles a detail the spec leaves open**
- Repeating Generate or Approve answers with the file even when the transaction is no longer active. Every other request on an inactive transaction or an approved file is refused, including uploading the same bytes again.
- Rejecting a version again with a different reason is a new decision. The same decision with the same reason is the repeat.
- Signing, reviewing or approving before the checklist exists is refused: "Generate the checklist first."
- The database's clock stamps each change, after the lock. Two copies of the service therefore can't disagree about which decision came last.
- If saving fails after the object is stored, compliance-node checks whether the row was saved anyway before it removes the object. A failed commit can still have happened, and a row without its object would be worse than an object without a row.

## File map

| Area | Create | Modify |
|---|---|---|
| Contracts | — | `contracts/thrift/compliance.thrift`; regenerated `contracts/{go,node,python,json}` |
| Node kit | `platform/observability/node/src/{body,body.test,thrift-client.test}.ts` | `platform/observability/node/src/{thrift-server,thrift-client,server,index}.ts` |
| compliance-node rules | `src/domain/{checklist,input,changes}.ts`, each with a `.test.ts`; `src/test-files.ts` | `jest.config.js`, `tsconfig.build.json` |
| compliance-node storage | `migrations/1797379200000_documents-and-reviews.sql`, `src/{file-store,file-store.test}.ts` | `src/{audit-store,audit,storage,storage.test,migrations.test}.ts` |
| compliance-node service | `src/{transactions,compliance-files,documents-handler}.ts`, each with a `.test.ts`; `src/thrift-mapping.ts` | `src/{service,service.test,main}.ts`, `service.yaml`, `compose.yaml` |
| API contracts and security | `contracts/api/src/{documents,documents.test}.ts` | `contracts/api/src/{auth,audit,index}.ts`, `platform/security/src/{permissions.json,permissions.test.ts}`, `platform/gateway/src/permissions.test.ts` |
| Gateway | `src/mappers/documents.ts`, `src/routes/documents.ts`, `src/{documents,clients}.test.ts` | `src/{config,clients,app,test-helpers,permissions.test}.ts`, `service.yaml` |
| Web server | `src/documents.test.ts` | `src/{config,gateway-client,app,test-gateway}.ts`, `src/routes/bff.ts`, `service.yaml` |
| web-hydra | `src/useComplianceFile.ts`, `src/components/{DocumentsSection,DocumentsSection.test,DocumentItem,ReviewActions,ApproveFile}.tsx`, `src/pages/{ComplianceReviewsPage,ComplianceReviewsPage.test}.tsx` | `src/{api,api.test,format,test-setup}.ts`, `src/{App,App.test,test-utils,audit-format}.tsx`, `src/components/{icons,Layout,Layout.test,StatusChip,ActivitySection.test}.tsx`, `src/pages/{TransactionPage,TransactionPage.test}.tsx` |
| Stack tests | `tests/integration/src/{documents.test,files}.ts`, `tests/cypress/cypress/e2e/documents-and-review.cy.ts`, `tests/cypress/cypress/support/documents.ts` | `tests/integration/src/{client,permissions.test,tracing.test}.ts` |
| Docs | `docs/adr/ADR-011-documents-through-the-gateway.md` | `docs/adr/ADR-005-idempotency-retries-timeouts.md`, `docs/runbook.md`, `README.md`, `services/compliance-node/README.md` |

---

### Task 1: The Thrift contract

**Files:**
- Modify: `contracts/thrift/compliance.thrift`; regenerate `contracts/{go,node,python,json}`

**Interfaces:**
- Produces: `ComplianceService` operations `getComplianceFile`, `getDocumentContent`, `uploadDocument`, `generateChecklist`, `sendForSignature`, `recordSignature`, `reviewDocument`, `approveFile`, `listFiles`.
- Produces (Node): enums `compliance.{ChecklistItemType,ItemStatus,FileState,SignerRole,ReviewDecision}` and classes `compliance.{Signer,Review,Document,ChecklistItem,ComplianceFile,UploadDocumentRequest,DocumentContent,ReviewDocumentRequest,FileSummary,FileFilter,FilePage}`. An absent optional field reads as `null`. A `binary` field is a `Buffer`.

- [ ] **Step 1: Extend the IDL**

In `contracts/thrift/compliance.thrift`, replace:

```thrift
// Compliance & Documents (Node.js): checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock.
// Owned records: Document, Checklist, Review, AuditEvent.
// The audit trail comes first (phase 2, slice 1; ADR-009). Document and review operations follow in slice 3.
```

with:

```thrift
// Compliance & Documents (Node.js): checklist rules, document metadata/versioning, review workflow, audit trail, e-sign mock.
// Owned records: Document, Checklist, Review, AuditEvent.
// The audit trail is ADR-009. Documents, signatures and reviews are ADR-011: a transaction's "file" is all of them together.
```

In `contracts/thrift/compliance.thrift`, replace:

```thrift
struct AuditPage {
  1: required list<AuditEvent> items
  2: required common.PageInfo page
}
```

with:

```thrift
struct AuditPage {
  1: required list<AuditEvent> items
  2: required common.PageInfo page
}

/** The six items of every transaction's checklist. */
enum ChecklistItemType {
  PURCHASE_AGREEMENT = 1
  SELLER_DISCLOSURE = 2
  INSPECTION_REPORT = 3
  APPRAISAL_REPORT = 4
  LOAN_APPROVAL = 5
  CLOSING_DISCLOSURE = 6
}

/** Worked out from the item's latest version. */
enum ItemStatus {
  MISSING = 1
  AWAITING_SIGNATURES = 2
  READY_FOR_REVIEW = 3
  ACCEPTED = 4
  REJECTED = 5
}

enum FileState {
  NEEDS_REVIEW = 1
  WAITING = 2
  READY_TO_APPROVE = 3
  APPROVED = 4
}

enum SignerRole {
  BUYER = 1
  SELLER = 2
}

enum ReviewDecision {
  ACCEPTED = 1
  REJECTED = 2
}

struct Signer {
  1: required string id
  2: required SignerRole role
  3: required string name
  4: optional string signedAt         // RFC 3339
  5: optional string recordedBy
}

struct Review {
  1: required ReviewDecision decision
  2: optional string reason
  3: required string reviewerId
  4: required string decidedAt        // RFC 3339
}

/** One uploaded version. */
struct Document {
  1: required string id
  2: required i32 version
  3: required string fileName
  4: required string contentType
  5: required i32 sizeBytes
  6: required string sha256
  7: required string uploadedBy
  8: required string uploadedAt       // RFC 3339
  9: optional string sentForSignatureAt
  /** Empty until it is sent for signature. */
  10: required list<Signer> signers
  /** The latest decision. */
  11: optional Review review
}

struct ChecklistItem {
  1: required ChecklistItemType type
  /** Who must sign; empty when nobody does. */
  2: required list<SignerRole> signedBy
  3: required ItemStatus status
  /** Newest first. */
  4: required list<Document> versions
}

/** A transaction's checklist, documents, signatures and reviews. */
struct ComplianceFile {
  1: required string transactionId
  /** Always the six items, in checklist order. */
  2: required list<ChecklistItem> items
  /** The fields below are absent until the checklist is generated. */
  3: optional FileState state
  4: optional string generatedBy
  5: optional string generatedAt
  6: optional string approvedBy
  7: optional string approvedAt
}

struct UploadDocumentRequest {
  1: required string transactionId
  2: required ChecklistItemType item
  3: required string fileName
  4: required binary content
}

struct DocumentContent {
  1: required string fileName
  2: required string contentType
  3: required binary content
}

struct ReviewDocumentRequest {
  1: required string transactionId
  2: required string documentId
  3: required ReviewDecision decision
  /** Required when rejecting. */
  4: optional string reason
}

/** A row of the reviewer's list. */
struct FileSummary {
  1: required string transactionId
  2: required string address
  3: required common.ISODate closingDate
  4: required FileState state
  5: required i32 readyItems
  6: required i32 acceptedItems
  7: required i32 totalItems
}

struct FileFilter {
  1: optional FileState state
}

struct FilePage {
  1: required list<FileSummary> items
  2: required common.PageInfo page
}
```

In `contracts/thrift/compliance.thrift`, replace:

```thrift
  AuditPage listAuditEvents(1: common.RequestContext rc, 2: AuditFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
```

with:

```thrift
  AuditPage listAuditEvents(1: common.RequestContext rc, 2: AuditFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)

  // Every change below reads the transaction from transaction-go first, under the caller's scope (ADR-011).
  // A document, signer or transaction id that is unknown, malformed or belongs elsewhere answers NotFound.

  /** Not scoped: the gateway reads the transaction under the caller's scope first. */
  ComplianceFile getComplianceFile(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound)

  /** The bytes of one version. Not scoped, as above. */
  DocumentContent getDocumentContent(1: common.RequestContext rc, 2: string transactionId, 3: string documentId)
    throws (1: common.NotFound notFound, 2: common.Unavailable unavailable)

  /** Adds the item's next version. The same bytes as the latest version add nothing. */
  ComplianceFile uploadDocument(1: common.RequestContext rc, 2: UploadDocumentRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /** Once per transaction; generating again answers with the existing file. */
  ComplianceFile generateChecklist(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** Asks every matching party for a signature on the item's latest version. */
  ComplianceFile sendForSignature(1: common.RequestContext rc, 2: string transactionId, 3: string documentId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  ComplianceFile recordSignature(1: common.RequestContext rc, 2: string transactionId, 3: string signerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  ComplianceFile reviewDocument(1: common.RequestContext rc, 2: ReviewDocumentRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)

  /** Final: an approved file's documents can't change. */
  ComplianceFile approveFile(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)

  /** Generated checklists, soonest closing date first. */
  FilePage listFiles(1: common.RequestContext rc, 2: FileFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
```

- [ ] **Step 2: Regenerate the contracts**

Run: `npm run codegen`
Expected: exit 0, ending with `Done.`. If the Thrift compiler image is missing (it is, after the Podman machine was rebuilt on 2026-12-15), the command builds it first. That downloads Debian packages and the Thrift source, and takes a few minutes.

Run: `git status --short contracts`
Expected: only `contracts/thrift/compliance.thrift`, `contracts/json/compliance.json`, and files under `contracts/go/gen/compliance`, `contracts/node/gen/{compliance_types,ComplianceService}.*` and `contracts/python/src/brokerflow_contracts/compliance`.

- [ ] **Step 3: Check that the change is compatible**

Run: `npm run test:contract:static`
Expected: PASS. The compatibility check against `main` accepts the additions, and the conformance plan includes the nine new calls.

- [ ] **Step 4: Commit**

```bash
git add contracts/thrift/compliance.thrift contracts/json/compliance.json contracts/go/gen/compliance contracts/node/gen contracts/python/src/brokerflow_contracts/compliance
git commit -m "feat(contracts): documents, signatures and reviews in ComplianceService" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The Node kit: a body limit and the dependency error

**Files:**
- Create: `platform/observability/node/src/body.ts`
- Modify: `platform/observability/node/src/{thrift-server,thrift-client,server,index}.ts`
- Test: `platform/observability/node/src/{body,thrift-client}.test.ts`

**Interfaces:**
- Consumes: `ComplianceService`, `compliance.*` (Task 1), in the 10 MB test only.
- Produces (exported from `@brokerflow/observability`):
  - `class BodyTooLargeError extends Error { status: 413; expose: true; maxBytes: number }`
  - `readBody(req: IncomingMessage, maxBytes?: number): Promise<Buffer>`
  - `createServiceApp({ processor, ready?, logger?, maxBodyBytes? })`; above the limit `POST /thrift` answers 413.
  - `dependencyError(dependency: string, err: unknown): Error`

- [ ] **Step 1: Write the failing tests**

Create `platform/observability/node/src/body.test.ts`:

```ts
import type { AddressInfo } from "node:net";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { HealthService } from "@brokerflow/contracts";
import { BodyTooLargeError, createServiceApp, healthStatus, readBody } from "./index.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function listening(server: Server): Promise<string> {
  servers.push(server);
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Answers the body's length, or the error's status and message. */
function start(maxBytes?: number): Promise<string> {
  const server = createServer((req, res) => {
    readBody(req, maxBytes).then(
      (body) => res.end(String(body.length)),
      (err: BodyTooLargeError) => {
        res.statusCode = err.status;
        res.end(err.message);
      },
    );
  });
  return listening(server.listen(0));
}

/** A body sent in pieces, so it has no Content-Length. */
function chunked(pieces: number, size: number): RequestInit {
  let left = pieces;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left-- > 0) controller.enqueue(new Uint8Array(size));
      else controller.close();
    },
  });
  return { method: "POST", body, duplex: "half" } as RequestInit;
}

describe("readBody", () => {
  it("reads a whole body up to and including the limit", async () => {
    const url = await start(1000);
    expect(await (await fetch(url, { method: "POST", body: new Uint8Array(1000) })).text()).toBe("1000");
    expect(await (await fetch(url, chunked(10, 100))).text()).toBe("1000");
    expect(await (await fetch(url, { method: "POST" })).text()).toBe("0");
  });

  it("has no limit unless one is given", async () => {
    const url = await start();
    expect(await (await fetch(url, { method: "POST", body: new Uint8Array(200_000) })).text()).toBe("200000");
  });

  it("refuses a larger body, whether or not its length was declared", async () => {
    const url = await start(1000);
    for (const init of [{ method: "POST", body: new Uint8Array(1001) }, chunked(50, 100)]) {
      const res = await fetch(url, init);
      expect(res.status).toBe(413);
      expect(await res.text()).toBe("The request body is larger than 1000 bytes");
    }
    // The client got its answer, and the server still takes the next request.
    expect((await fetch(url, { method: "POST", body: "ok" })).status).toBe(200);
  });
});

describe("createServiceApp's body limit", () => {
  it("answers 413 above maxBodyBytes", async () => {
    const processor = new HealthService.Processor({ health: () => healthStatus("probe", "test") });
    const url = await listening(createServiceApp({ processor, maxBodyBytes: 100 }).listen(0));
    const res = await fetch(`${url}/thrift`, { method: "POST", body: new Uint8Array(101) });
    expect(res.status).toBe(413);
  });
});
```

Create `platform/observability/node/src/thrift-client.test.ts`:

```ts
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { common, compliance, ComplianceService, thrift } from "@brokerflow/contracts";
import { callThrift, createServiceApp, dependencyError, ThriftCallError } from "./index.js";

describe("dependencyError", () => {
  it("passes a declared exception on as it is", () => {
    const notFound = new common.NotFound({ message: "transaction t-1 not found" });
    expect(dependencyError("transaction-go", notFound)).toBe(notFound);
  });

  it.each([
    ["a timeout", new ThriftCallError("timeout", "transaction-go:9101 did not answer within 2000 ms")],
    ["a refused connection", new ThriftCallError("transport", "connect ECONNREFUSED")],
    ["the other service's internal error", new thrift.Thrift.TApplicationException(0, "internal error")],
    ["anything else", "boom"],
  ])("turns %s into Unavailable, naming the dependency", (_name, err) => {
    const mapped = dependencyError("transaction-go", err);
    expect(mapped).toBeInstanceOf(common.Unavailable);
    expect(mapped).toMatchObject({ dependency: "transaction-go", message: "transaction-go did not answer" });
  });
});

describe("binary fields", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
  });

  it("carries a 10 MB file both ways unchanged", async () => {
    const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
    const content = randomBytes(10 * 1024 * 1024);
    let received = "";
    const handler = {
      uploadDocument: async (_rc: unknown, req: InstanceType<typeof compliance.UploadDocumentRequest>) => {
        received = sha256(req.content);
        return new compliance.ComplianceFile({ transactionId: req.transactionId, items: [] });
      },
      getDocumentContent: async (_rc: unknown, _transactionId: string, _documentId: string) =>
        new compliance.DocumentContent({ fileName: "big.pdf", contentType: "application/pdf", content }),
    };
    server = createServiceApp({ processor: new ComplianceService.Processor(handler), maxBodyBytes: 11 * 1024 * 1024 }).listen(0);
    await new Promise((resolve) => server!.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
    type Client = InstanceType<typeof ComplianceService.Client>;
    const rc = new common.RequestContext({ requestId: "r-1", userId: "u-1", role: "coordinator" });

    const req = new compliance.UploadDocumentRequest({
      transactionId: "t-1",
      item: compliance.ChecklistItemType.PURCHASE_AGREEMENT,
      fileName: "big.pdf",
      content,
    });
    await callThrift(ComplianceService, url, (c: Client) => c.uploadDocument(rc, req), { timeoutMs: 20_000 });
    expect(received).toBe(sha256(content));

    const answer = await callThrift(ComplianceService, url, (c: Client) => c.getDocumentContent(rc, "t-1", "d-1"), { timeoutMs: 20_000 });
    expect(answer.content.length).toBe(content.length);
    expect(sha256(answer.content)).toBe(sha256(content));
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w @brokerflow/observability -- body.test thrift-client --coverage=false`
Expected: FAIL: `index.js` does not export `readBody`, `BodyTooLargeError` or `dependencyError`.

- [ ] **Step 3: Implement**

Create `platform/observability/node/src/body.ts`:

```ts
import type { IncomingMessage } from "node:http";

/** A request body over the limit. Koa answers its status, and its message because it is exposed. */
export class BodyTooLargeError extends Error {
  readonly status = 413;
  readonly expose = true;
  constructor(readonly maxBytes: number) {
    super(`The request body is larger than ${maxBytes} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/**
 * Reads a request's body into memory, up to maxBytes. A larger declared Content-Length is refused before
 * anything is read; a body without one is refused as soon as it passes the limit. The rest is read and
 * thrown away, so that the client can finish sending and then read the answer.
 */
export function readBody(req: IncomingMessage, maxBytes = Number.POSITIVE_INFINITY): Promise<Buffer> {
  if (Number(req.headers["content-length"] ?? 0) > maxBytes) return Promise.reject(new BodyTooLargeError(maxBytes));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) {
        chunks.push(chunk);
        return;
      }
      req.off("data", onData);
      req.resume();
      reject(new BodyTooLargeError(maxBytes));
    };
    req.on("data", onData);
    req.once("end", () => resolve(Buffer.concat(chunks)));
    req.once("error", reject);
  });
}
```

In `platform/observability/node/src/thrift-server.ts`, replace:

```ts
import type { Context, Middleware } from "koa";
import thrift from "thrift";
```

with:

```ts
import type { Middleware } from "koa";
import thrift from "thrift";
import { readBody } from "./body.js";
```

In `platform/observability/node/src/thrift-server.ts`, replace:

```ts
async function readBody(ctx: Context): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of ctx.req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** Koa middleware for `POST /thrift`. */
export function thriftMiddleware(processor: ThriftProcessor): Middleware {
  return async (ctx) => {
    const reply = await processThrift(processor, await readBody(ctx));
```

with:

```ts
/** Koa middleware for `POST /thrift`. A request over maxBodyBytes answers 413. */
export function thriftMiddleware(processor: ThriftProcessor, { maxBodyBytes }: { maxBodyBytes?: number } = {}): Middleware {
  return async (ctx) => {
    const reply = await processThrift(processor, await readBody(ctx.req, maxBodyBytes));
```

In `platform/observability/node/src/server.ts`, replace:

```ts
  ready?: ReadyCheck;
  logger?: Logger;
}
```

with:

```ts
  ready?: ReadyCheck;
  logger?: Logger;
  /** The largest Thrift request accepted; larger ones answer 413. No limit by default. */
  maxBodyBytes?: number;
}
```

In `platform/observability/node/src/server.ts`, replace:

```ts
  router.post("/thrift", thriftMiddleware(options.processor));
```

with:

```ts
  router.post("/thrift", thriftMiddleware(options.processor, { maxBodyBytes: options.maxBodyBytes }));
```

In `platform/observability/node/src/thrift-client.ts`, replace:

```ts
import thrift from "thrift";

export type ThriftFailureKind = "timeout" | "transport";
```

with:

```ts
import thrift from "thrift";
import { common } from "@brokerflow/contracts";

export type ThriftFailureKind = "timeout" | "transport";
```

Append to `platform/observability/node/src/thrift-client.ts`:

```ts
/**
 * What a service answers when its call to another service fails (ADR-010), like the Go kit's DependencyError.
 * An exception the other service declared (NotFound, Conflict, ...) is passed on as it is. Anything else (a
 * timeout, a refused connection, the other service's internal error) becomes common.Unavailable.
 */
export function dependencyError(dependency: string, err: unknown): Error {
  const { TApplicationException, TException } = thrift.Thrift;
  if (err instanceof TException && !(err instanceof TApplicationException)) return err;
  return new common.Unavailable({ message: `${dependency} did not answer`, dependency });
}
```

In `platform/observability/node/src/index.ts`, replace:

```ts
export { callThrift, ThriftCallError, type CallOptions, type ServiceModule } from "./thrift-client.js";
```

with:

```ts
export { callThrift, dependencyError, ThriftCallError, type CallOptions, type ServiceModule } from "./thrift-client.js";
export { BodyTooLargeError, readBody } from "./body.js";
```

- [ ] **Step 4: Run the tests and lint**

Run: `npm test -w @brokerflow/observability && npm run lint -w @brokerflow/observability`
Expected: PASS, with coverage above 80%.

- [ ] **Step 5: Build it, so the packages that import it see the change**

Run: `npx turbo run build --filter=@brokerflow/observability`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
git add platform/observability/node/src/body.ts platform/observability/node/src/body.test.ts platform/observability/node/src/thrift-client.ts platform/observability/node/src/thrift-client.test.ts platform/observability/node/src/thrift-server.ts platform/observability/node/src/server.ts platform/observability/node/src/index.ts
git commit -m "feat(observability): a request size limit and a dependency error for Node services" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The rules

**Files:**
- Create: `services/compliance-node/src/domain/{checklist,input,changes}.ts`
- Create: `services/compliance-node/src/test-files.ts` (test builders, also used by Tasks 4 and 6)
- Modify: `services/compliance-node/{jest.config.js,tsconfig.build.json}`
- Test: `services/compliance-node/src/domain/{checklist,input,changes}.test.ts`

**Interfaces:**
- Produces (`domain/checklist.ts`): types `ItemKey`, `SignerRole`, `ReviewDecision`, `ItemStatus`, `FileState`, `ItemDefinition`, `Signer`, `Review`, `DocumentVersion`, `Checklist`, `ComplianceFile`, `Summary`; `ITEMS`; `itemDefinition(key)`, `versionsOf(file, key)`, `itemStatus(item, latest)`, `summarize(file): Summary`.
- Produces (`domain/input.ts`): `MAX_DOCUMENT_BYTES`, `class Invalid extends Error { problems: { field, message }[] }`, `checkUpload({ fileName, content }): { fileName, contentType }`, `checkVerdict({ decision, reason }): Verdict`.
- Produces (`domain/changes.ts`): `TransactionFacts`, `Stamp`, `NewDocument`, `Change`, `class Refused`, `class NotInFile`; `decideUpload`, `decideGenerate`, `decideSend`, `decideSignature`, `decideReview`, `decideApproval`, each `(file, facts, stamp, …) => Change | undefined`, where `undefined` means a repeat; `applyChange(file, change): ComplianceFile`; `describeChange(file, change): { action, details }`.

The domain uses the database's lower-case names (`purchase_agreement`, `ready_for_review`). Task 6 maps them to the Thrift enums.

- [ ] **Step 1: Write the test builders**

Create `services/compliance-node/src/test-files.ts`:

```ts
// Builders for tests: a transaction's facts, stamps, and files in each state a rule can meet.
import { randomUUID } from "node:crypto";
import {
  applyChange,
  decideApproval,
  decideGenerate,
  decideReview,
  decideSend,
  decideSignature,
  decideUpload,
  type Change,
  type NewDocument,
  type Stamp,
  type TransactionFacts,
} from "./domain/changes.js";
import { ITEMS, versionsOf, type ComplianceFile, type ItemKey } from "./domain/checklist.js";

export const TRANSACTION = "11111111-1111-4111-8111-111111111111";
export const AT = "2027-01-05T10:00:00.000Z";

export const facts = (over: Partial<TransactionFacts> = {}): TransactionFacts => ({
  active: true,
  address: "12 Harbour St",
  closingDate: "2027-02-15",
  parties: [
    { role: "buyer", name: "Alex Buyer" },
    { role: "buyer", name: "Blake Buyer" },
    { role: "seller", name: "Sam Seller" },
  ],
  ...over,
});

export const stamp = (by = "u-coordinator", at = AT): Stamp => ({ by, at, newId: randomUUID });

export const emptyFile = (transactionId = TRANSACTION): ComplianceFile => ({ transactionId, versions: [] });

export const newDocument = (item: ItemKey, over: Partial<NewDocument> = {}): NewDocument => {
  const id = over.id ?? randomUUID();
  return {
    id,
    item,
    fileName: `${item}.pdf`,
    contentType: "application/pdf",
    sizeBytes: 1000,
    sha256: `sha-${id}`,
    objectKey: `transactions/${TRANSACTION}/${id}`,
    ...over,
  };
};

/** The file after a change that must not be a repeat. */
export function after(file: ComplianceFile, change: Change | undefined): ComplianceFile {
  if (!change) throw new Error("expected a change, got a repeat");
  return applyChange(file, change);
}

export const latest = (file: ComplianceFile, item: ItemKey) => versionsOf(file, item)[0]!;

export const upload = (file: ComplianceFile, item: ItemKey, over: Partial<NewDocument> = {}) =>
  after(file, decideUpload(file, facts(), stamp(), newDocument(item, over)));

export const generate = (file: ComplianceFile) => after(file, decideGenerate(file, facts(), stamp()));

/** Sends the item's latest version and records every signature. */
export function sign(file: ComplianceFile, item: ItemKey): ComplianceFile {
  let next = after(file, decideSend(file, facts(), stamp(), latest(file, item).id));
  for (const signer of latest(next, item).signers) next = after(next, decideSignature(next, facts(), stamp(), signer.id));
  return next;
}

export const accept = (file: ComplianceFile, item: ItemKey) =>
  after(file, decideReview(file, facts(), stamp("u-compliance"), latest(file, item).id, { decision: "accepted" }));

export const reject = (file: ComplianceFile, item: ItemKey, reason = "Page 3 is missing") =>
  after(file, decideReview(file, facts(), stamp("u-compliance"), latest(file, item).id, { decision: "rejected", reason }));

/** Every item uploaded, signed and accepted: ready to approve. */
export function acceptedFile(): ComplianceFile {
  let file = generate(emptyFile());
  for (const item of ITEMS) {
    file = upload(file, item.key);
    if (item.signedBy.length > 0) file = sign(file, item.key);
    file = accept(file, item.key);
  }
  return file;
}

export const approvedFile = () => {
  const file = acceptedFile();
  return after(file, decideApproval(file, facts(), stamp("u-compliance")));
};

/** Bytes that start like a PDF. */
export const pdfBytes = (text = "hello") => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);
```

- [ ] **Step 2: Write the failing tests**

Create `services/compliance-node/src/domain/checklist.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import { accept, acceptedFile, after, approvedFile, emptyFile, facts, generate, latest, reject, sign, stamp, upload } from "../test-files.js";
import { decideSend } from "./changes.js";
import { itemDefinition, ITEMS, itemStatus, summarize, versionsOf, type ComplianceFile, type ItemKey } from "./checklist.js";

const status = (file: ComplianceFile, item: ItemKey) => itemStatus(itemDefinition(item), versionsOf(file, item)[0]);

describe("the checklist", () => {
  it("has six items, and says who signs each", () => {
    expect(ITEMS.map((i) => [i.title, i.signedBy])).toEqual([
      ["Purchase agreement", ["buyer", "seller"]],
      ["Seller's disclosure", ["seller", "buyer"]],
      ["Inspection report", []],
      ["Appraisal report", []],
      ["Loan approval", []],
      ["Closing disclosure", ["buyer"]],
    ]);
  });

  it("lists an item's versions newest first", () => {
    const file = upload(upload(upload(emptyFile(), "loan_approval"), "inspection_report"), "loan_approval");
    expect(versionsOf(file, "loan_approval").map((v) => v.version)).toEqual([2, 1]);
    expect(versionsOf(file, "closing_disclosure")).toEqual([]);
  });
});

describe("an item's status", () => {
  const generated = generate(emptyFile());

  it("is missing until something is uploaded", () => {
    expect(status(generated, "loan_approval")).toBe("missing");
  });

  it("is ready for review once uploaded, when nobody signs it", () => {
    expect(status(upload(generated, "loan_approval"), "loan_approval")).toBe("ready_for_review");
  });

  it("awaits signatures before it is sent, and until the last one", () => {
    const uploaded = upload(generated, "purchase_agreement");
    expect(status(uploaded, "purchase_agreement")).toBe("awaiting_signatures");
    const sent = after(uploaded, decideSend(uploaded, facts(), stamp(), latest(uploaded, "purchase_agreement").id));
    expect(status(sent, "purchase_agreement")).toBe("awaiting_signatures");
    expect(status(sign(uploaded, "purchase_agreement"), "purchase_agreement")).toBe("ready_for_review");
  });

  it("follows the reviewer's decision on the latest version", () => {
    const uploaded = upload(generated, "loan_approval");
    expect(status(accept(uploaded, "loan_approval"), "loan_approval")).toBe("accepted");
    const rejected = reject(uploaded, "loan_approval");
    expect(status(rejected, "loan_approval")).toBe("rejected");
    expect(status(upload(rejected, "loan_approval"), "loan_approval")).toBe("ready_for_review");
  });

  it("shows a rejection before missing signatures", () => {
    expect(status(reject(upload(generated, "purchase_agreement"), "purchase_agreement"), "purchase_agreement")).toBe("rejected");
  });
});

describe("the file's state", () => {
  const generated = generate(emptyFile());

  it("waits on others while there is nothing to review", () => {
    expect(summarize(generated)).toEqual({ state: "waiting", readyItems: 0, acceptedItems: 0 });
    expect(summarize(upload(generated, "purchase_agreement")).state).toBe("waiting");
    const oneAccepted = accept(upload(generated, "loan_approval"), "loan_approval");
    expect(summarize(oneAccepted)).toEqual({ state: "waiting", readyItems: 0, acceptedItems: 1 });
    expect(summarize(reject(upload(generated, "loan_approval"), "loan_approval")).state).toBe("waiting");
  });

  it("needs review as soon as one item is ready", () => {
    const file = accept(upload(upload(generated, "loan_approval"), "appraisal_report"), "loan_approval");
    expect(summarize(file)).toEqual({ state: "needs_review", readyItems: 1, acceptedItems: 1 });
  });

  it("is ready to approve when all six are accepted, then approved", () => {
    expect(summarize(acceptedFile())).toEqual({ state: "ready_to_approve", readyItems: 0, acceptedItems: 6 });
    expect(summarize(approvedFile())).toEqual({ state: "approved", readyItems: 0, acceptedItems: 6 });
  });
});
```

Create `services/compliance-node/src/domain/input.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import { checkUpload, checkVerdict, Invalid, MAX_DOCUMENT_BYTES } from "./input.js";

const PDF = Buffer.from("%PDF-1.4\n");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

const problems = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    if (err instanceof Invalid) return err.problems;
    throw err;
  }
  return [];
};

describe("checkUpload", () => {
  it.each([
    ["application/pdf", PDF],
    ["image/png", PNG],
    ["image/jpeg", JPEG],
  ])("takes the type %s from the first bytes, whatever the name says", (contentType, content) => {
    expect(checkUpload({ fileName: "notes.txt", content })).toEqual({ fileName: "notes.txt", contentType });
  });

  it.each([
    ["an empty file", Buffer.alloc(0), "The file is empty."],
    ["a renamed text file", Buffer.from("hello"), "Upload a PDF, PNG or JPEG file."],
    ["a PDF that doesn't start at the first byte", Buffer.concat([Buffer.from(" "), PDF]), "Upload a PDF, PNG or JPEG file."],
    ["a file over 10 MB", Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES)]), "The file is larger than 10 MB."],
  ])("refuses %s", (_name, content, message) => {
    expect(problems(() => checkUpload({ fileName: "a.pdf", content }))).toEqual([{ field: "content", message }]);
  });

  it("accepts exactly 10 MB", () => {
    const content = Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES - PDF.length)]);
    expect(checkUpload({ fileName: "a.pdf", content }).contentType).toBe("application/pdf");
  });

  it.each([
    ["C:\\Users\\casey\\deal.pdf", "deal.pdf"],
    ["../../etc/deal.pdf", "deal.pdf"],
    ["  de\u0000al\u001f.pdf\r\n", "deal.pdf"],
    ["Überweisung 🏠.pdf", "Überweisung 🏠.pdf"],
  ])("keeps only the name of %j", (fileName, expected) => {
    expect(checkUpload({ fileName, content: PDF }).fileName).toBe(expected);
  });

  it.each(["", "   ", "folder/", "x".repeat(201)])("refuses the name %j", (fileName) => {
    expect(problems(() => checkUpload({ fileName, content: PDF }))).toEqual([
      { field: "fileName", message: "Use a file name of 1 to 200 characters." },
    ]);
  });

  it("counts characters, not UTF-16 units", () => {
    expect(checkUpload({ fileName: "🏠".repeat(200), content: PDF }).fileName).toHaveLength(400);
  });

  it("reports every problem, and says the first in its message", () => {
    const run = () => checkUpload({ fileName: "", content: Buffer.alloc(0) });
    expect(problems(run).map((p) => p.field)).toEqual(["content", "fileName"]);
    expect(run).toThrow("The file is empty.");
  });
});

describe("checkVerdict", () => {
  it("drops a reason given with an acceptance", () => {
    expect(checkVerdict({ decision: "accepted", reason: "looks fine" })).toEqual({ decision: "accepted" });
  });

  it("trims a rejection's reason", () => {
    expect(checkVerdict({ decision: "rejected", reason: "  Page 3 is missing " })).toEqual({ decision: "rejected", reason: "Page 3 is missing" });
  });

  it.each([
    [undefined, "Give a reason."],
    ["  ", "Give a reason."],
    ["x".repeat(501), "Use at most 500 characters."],
  ])("refuses a rejection with the reason %j", (reason, message) => {
    expect(problems(() => checkVerdict({ decision: "rejected", reason }))).toEqual([{ field: "reason", message }]);
  });
});
```

Create `services/compliance-node/src/domain/changes.test.ts`:

```ts
import { describe, expect, it } from "@jest/globals";
import {
  accept,
  acceptedFile,
  after,
  approvedFile,
  AT,
  emptyFile,
  facts,
  generate,
  latest,
  newDocument,
  reject,
  sign,
  stamp,
  upload,
} from "../test-files.js";
import {
  applyChange,
  decideApproval,
  decideGenerate,
  decideReview,
  decideSend,
  decideSignature,
  decideUpload,
  describeChange,
  NotInFile,
  Refused,
  type Change,
} from "./changes.js";
import type { ComplianceFile } from "./checklist.js";

const INACTIVE = "This transaction is not active, so its documents can't change.";
const APPROVED = "This file is approved, so its documents can't change.";
const NO_CHECKLIST = "Generate the checklist first.";
const closed = facts({ active: false });

describe("what stops every change", () => {
  const file = sign(upload(generate(emptyFile()), "purchase_agreement"), "purchase_agreement");
  const doc = latest(file, "purchase_agreement");
  const changes: [string, (f: ComplianceFile, t: typeof closed) => unknown][] = [
    ["uploading", (f, t) => decideUpload(f, t, stamp(), newDocument("loan_approval"))],
    ["sending", (f, t) => decideSend(f, t, stamp(), doc.id)],
    ["signing", (f, t) => decideSignature(f, t, stamp(), doc.signers[0]!.id)],
    ["reviewing", (f, t) => decideReview(f, t, stamp(), doc.id, { decision: "accepted" })],
  ];

  it.each(changes)("%s is refused when the transaction is not active", (_name, run) => {
    expect(() => run(file, closed)).toThrow(Refused);
    expect(() => run(file, closed)).toThrow(INACTIVE);
  });

  it.each(changes)("%s is refused once the file is approved", (_name, run) => {
    expect(() => run(approvedFile(), facts())).toThrow(Refused);
    expect(() => run(approvedFile(), facts())).toThrow(APPROVED);
  });

  it("uploading the same bytes again is refused too once the file is approved", () => {
    const approved = approvedFile();
    const same = newDocument("loan_approval", { sha256: latest(approved, "loan_approval").sha256 });
    expect(() => decideUpload(approved, facts(), stamp(), same)).toThrow(APPROVED);
  });

  it("generating and approving need an active transaction, but repeating them does not", () => {
    expect(() => decideGenerate(emptyFile(), closed, stamp())).toThrow(INACTIVE);
    expect(() => decideApproval(acceptedFile(), closed, stamp())).toThrow(INACTIVE);
    expect(decideGenerate(approvedFile(), closed, stamp())).toBeUndefined();
    expect(decideApproval(approvedFile(), closed, stamp())).toBeUndefined();
  });
});

describe("uploading", () => {
  it("adds the item's next version, before or after the checklist", () => {
    const first = upload(emptyFile(), "loan_approval");
    expect(latest(first, "loan_approval")).toMatchObject({ version: 1, uploadedBy: "u-coordinator", uploadedAt: AT, signers: [] });
    const second = upload(generate(first), "loan_approval");
    expect(latest(second, "loan_approval").version).toBe(2);
    expect(second.versions).toHaveLength(2);
  });

  it("adds nothing for the same bytes as the latest version", () => {
    const file = upload(emptyFile(), "loan_approval", { sha256: "same" });
    const again = newDocument("loan_approval", { sha256: "same" });
    expect(decideUpload(file, facts(), stamp(), again)).toBeUndefined();
    // On another item, or after a different version, the same bytes are a new version.
    expect(decideUpload(file, facts(), stamp(), newDocument("appraisal_report", { sha256: "same" }))).toBeDefined();
    expect(decideUpload(upload(file, "loan_approval"), facts(), stamp(), again)).toMatchObject({ document: { version: 3 } });
  });

  it("refuses the file that was rejected", () => {
    const rejected = reject(upload(generate(emptyFile()), "loan_approval", { sha256: "same" }), "loan_approval");
    expect(() => decideUpload(rejected, facts(), stamp(), newDocument("loan_approval", { sha256: "same" }))).toThrow(
      "This is the file that was rejected. Upload a corrected one.",
    );
  });

  it("starts the new version without signatures or a review", () => {
    const signed = sign(upload(generate(emptyFile()), "purchase_agreement"), "purchase_agreement");
    const replaced = latest(upload(reject(signed, "purchase_agreement"), "purchase_agreement"), "purchase_agreement");
    expect(replaced).toMatchObject({ version: 2, signers: [] });
    expect(replaced.sentAt).toBeUndefined();
    expect(replaced.review).toBeUndefined();
  });
});

describe("generating the checklist", () => {
  it("copies the address and closing date, once", () => {
    expect(decideGenerate(emptyFile(), facts(), stamp())).toEqual({
      kind: "generate",
      address: "12 Harbour St",
      closingDate: "2027-02-15",
      checklist: { generatedBy: "u-coordinator", generatedAt: AT },
    });
    expect(decideGenerate(generate(emptyFile()), facts(), stamp())).toBeUndefined();
  });
});

describe("signing", () => {
  const file = upload(generate(emptyFile()), "seller_disclosure");
  const doc = latest(file, "seller_disclosure");
  const sent = after(file, decideSend(file, facts(), stamp(), doc.id));

  it("asks every matching party, in the item's order of roles", () => {
    expect(latest(sent, "seller_disclosure").sentAt).toBe(AT);
    expect(latest(sent, "seller_disclosure").signers).toEqual([
      { id: expect.any(String), role: "seller", name: "Sam Seller" },
      { id: expect.any(String), role: "buyer", name: "Alex Buyer" },
      { id: expect.any(String), role: "buyer", name: "Blake Buyer" },
    ]);
    expect(decideSend(sent, facts(), stamp(), doc.id)).toBeUndefined();
  });

  it("needs the checklist, an item that is signed, and the latest version", () => {
    const early = upload(emptyFile(), "seller_disclosure");
    expect(() => decideSend(early, facts(), stamp(), latest(early, "seller_disclosure").id)).toThrow(NO_CHECKLIST);
    const unsigned = upload(file, "loan_approval");
    expect(() => decideSend(unsigned, facts(), stamp(), latest(unsigned, "loan_approval").id)).toThrow("Loan approval doesn't need signatures.");
    expect(() => decideSend(upload(file, "seller_disclosure"), facts(), stamp(), doc.id)).toThrow("A newer version was uploaded. Send that one.");
    expect(() => decideSend(file, facts(), stamp(), "nope")).toThrow(NotInFile);
  });

  it("records each signature once, with who recorded it", () => {
    const signer = latest(sent, "seller_disclosure").signers[0]!;
    const signed = after(sent, decideSignature(sent, facts(), stamp("u-coordinator", "2027-01-06T09:00:00.000Z"), signer.id));
    expect(latest(signed, "seller_disclosure").signers[0]).toMatchObject({ signedAt: "2027-01-06T09:00:00.000Z", recordedBy: "u-coordinator" });
    expect(latest(signed, "seller_disclosure").signers[1]!.signedAt).toBeUndefined();
    expect(decideSignature(signed, facts(), stamp(), signer.id)).toBeUndefined();
    expect(() => decideSignature(sent, facts(), stamp(), "nope")).toThrow(NotInFile);
  });

  it("can't record a signature on a version that was replaced", () => {
    const replaced = upload(sent, "seller_disclosure");
    expect(() => decideSignature(replaced, facts(), stamp(), latest(sent, "seller_disclosure").signers[0]!.id)).toThrow(
      "A newer version was uploaded. Send that one.",
    );
  });

  it("stays possible on a rejected version", () => {
    expect(() => sign(reject(file, "seller_disclosure"), "seller_disclosure")).not.toThrow();
  });
});

describe("reviewing", () => {
  const file = upload(generate(emptyFile()), "loan_approval");
  const doc = latest(file, "loan_approval");
  const reviewer = stamp("u-compliance");

  it("keeps the latest decision, and a repeat changes nothing", () => {
    const accepted = accept(file, "loan_approval");
    expect(latest(accepted, "loan_approval").review).toEqual({ decision: "accepted", reviewerId: "u-compliance", decidedAt: AT });
    expect(decideReview(accepted, facts(), reviewer, doc.id, { decision: "accepted" })).toBeUndefined();

    const changed = reject(accepted, "loan_approval", "Wrong lender");
    expect(latest(changed, "loan_approval").review).toMatchObject({ decision: "rejected", reason: "Wrong lender" });
    expect(decideReview(changed, facts(), reviewer, doc.id, { decision: "rejected", reason: "Wrong lender" })).toBeUndefined();
    expect(decideReview(changed, facts(), reviewer, doc.id, { decision: "rejected", reason: "Wrong amount" })).toBeDefined();
  });

  it("needs the checklist and the latest version", () => {
    const early = upload(emptyFile(), "loan_approval");
    expect(() => decideReview(early, facts(), reviewer, latest(early, "loan_approval").id, { decision: "accepted" })).toThrow(NO_CHECKLIST);
    expect(() => decideReview(upload(file, "loan_approval"), facts(), reviewer, doc.id, { decision: "accepted" })).toThrow(
      "A newer version was uploaded. Review that one.",
    );
    expect(() => decideReview(file, facts(), reviewer, "nope", { decision: "accepted" })).toThrow(NotInFile);
  });

  it("accepts only when every signature is in, and counts the missing ones", () => {
    const unsent = upload(generate(emptyFile()), "purchase_agreement");
    const { id } = latest(unsent, "purchase_agreement");
    const accepting = (f: ComplianceFile) => () => decideReview(f, facts(), reviewer, id, { decision: "accepted" });
    expect(accepting(unsent)).toThrow("Waiting for 3 more signatures.");

    let partly = after(unsent, decideSend(unsent, facts(), stamp(), id));
    for (const signer of latest(partly, "purchase_agreement").signers.slice(0, 2)) {
      partly = after(partly, decideSignature(partly, facts(), stamp(), signer.id));
    }
    expect(accepting(partly)).toThrow("Waiting for 1 more signature.");

    // Rejecting waits for nobody.
    expect(decideReview(unsent, facts(), reviewer, id, { decision: "rejected", reason: "Wrong form" })).toBeDefined();
  });
});

describe("approving the file", () => {
  it("needs the checklist and all six items accepted", () => {
    expect(() => decideApproval(emptyFile(), facts(), stamp())).toThrow(NO_CHECKLIST);
    expect(() => decideApproval(generate(emptyFile()), facts(), stamp())).toThrow("6 items are not accepted yet.");
    expect(() => decideApproval(upload(acceptedFile(), "loan_approval"), facts(), stamp())).toThrow("1 item is not accepted yet.");
  });

  it("stamps the checklist, once", () => {
    const file = acceptedFile();
    const approved = after(file, decideApproval(file, facts(), stamp("u-compliance")));
    expect(approved.checklist).toMatchObject({ approvedBy: "u-compliance", approvedAt: AT, generatedBy: "u-coordinator" });
    expect(decideApproval(approved, facts(), stamp())).toBeUndefined();
  });
});

describe("what the audit trail says", () => {
  const said = (file: ComplianceFile, change: Change | undefined) => describeChange(applyChange(file, change!), change!);

  it("names the action, and the item by its title", () => {
    const uploaded = upload(generate(emptyFile()), "purchase_agreement");
    const { id } = latest(uploaded, "purchase_agreement");
    const item = { item: "Purchase agreement", version: "1" };

    const disclosure = newDocument("seller_disclosure", { sha256: "abc" });
    expect(said(uploaded, decideUpload(uploaded, facts(), stamp(), disclosure))).toEqual({
      action: "document.upload",
      details: { item: "Seller's disclosure", version: "1", sha256: "abc" },
    });
    expect(said(emptyFile(), decideGenerate(emptyFile(), facts(), stamp()))).toEqual({ action: "checklist.generate", details: {} });

    const send = decideSend(uploaded, facts(), stamp(), id);
    expect(said(uploaded, send)).toEqual({ action: "signature.request", details: { ...item, signers: "3" } });
    const sent = after(uploaded, send);
    const signature = decideSignature(sent, facts(), stamp(), latest(sent, "purchase_agreement").signers[0]!.id);
    expect(said(sent, signature)).toEqual({ action: "signature.record", details: { ...item, signer: "Alex Buyer" } });

    const signed = sign(uploaded, "purchase_agreement");
    expect(said(signed, decideReview(signed, facts(), stamp(), id, { decision: "accepted" }))).toEqual({ action: "document.accept", details: item });
    expect(said(signed, decideReview(signed, facts(), stamp(), id, { decision: "rejected", reason: "Blurred" }))).toEqual({
      action: "document.reject",
      details: { ...item, reason: "Blurred" },
    });
    const accepted = acceptedFile();
    expect(said(accepted, decideApproval(accepted, facts(), stamp()))).toEqual({ action: "checklist.approve", details: {} });
  });
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `npm test -w @brokerflow/compliance-node -- src/domain --coverage=false`
Expected: FAIL: `./checklist.js`, `./input.js` and `./changes.js` do not exist.

- [ ] **Step 4: Write the checklist**

Create `services/compliance-node/src/domain/checklist.ts`:

```ts
// The compliance checklist (ADR-011): its six items, each item's status, and the state of a transaction's file.
// Pure functions over plain data. Names are the ones the database stores.

export type SignerRole = "buyer" | "seller";
export type ReviewDecision = "accepted" | "rejected";
export type ItemStatus = "missing" | "awaiting_signatures" | "ready_for_review" | ReviewDecision;
export type FileState = "approved" | "ready_to_approve" | "needs_review" | "waiting";
export type ItemKey =
  | "purchase_agreement"
  | "seller_disclosure"
  | "inspection_report"
  | "appraisal_report"
  | "loan_approval"
  | "closing_disclosure";

export interface ItemDefinition {
  key: ItemKey;
  title: string;
  /** Whose signatures it needs: every party with one of these roles, in this order. */
  signedBy: readonly SignerRole[];
}

/** The same for every transaction. */
export const ITEMS: readonly ItemDefinition[] = [
  { key: "purchase_agreement", title: "Purchase agreement", signedBy: ["buyer", "seller"] },
  { key: "seller_disclosure", title: "Seller's disclosure", signedBy: ["seller", "buyer"] },
  { key: "inspection_report", title: "Inspection report", signedBy: [] },
  { key: "appraisal_report", title: "Appraisal report", signedBy: [] },
  { key: "loan_approval", title: "Loan approval", signedBy: [] },
  { key: "closing_disclosure", title: "Closing disclosure", signedBy: ["buyer"] },
];

export function itemDefinition(key: ItemKey): ItemDefinition {
  return ITEMS.find((item) => item.key === key)!;
}

export interface Signer {
  id: string;
  role: SignerRole;
  name: string;
  signedAt?: string;
  recordedBy?: string;
}

export interface Review {
  decision: ReviewDecision;
  reason?: string;
  reviewerId: string;
  decidedAt: string;
}

/** One uploaded version, with its signatures and the reviewer's latest decision on it. */
export interface DocumentVersion {
  id: string;
  item: ItemKey;
  version: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  objectKey: string;
  uploadedBy: string;
  uploadedAt: string;
  sentAt?: string;
  signers: Signer[];
  review?: Review;
}

export interface Checklist {
  generatedBy: string;
  generatedAt: string;
  approvedBy?: string;
  approvedAt?: string;
}

/** Everything compliance-node keeps about one transaction. No checklist until it is generated. */
export interface ComplianceFile {
  transactionId: string;
  versions: DocumentVersion[];
  checklist?: Checklist;
}

/** An item's versions, newest first. */
export function versionsOf(file: ComplianceFile, item: ItemKey): DocumentVersion[] {
  return file.versions.filter((v) => v.item === item).sort((a, b) => b.version - a.version);
}

/** An item's status, from its latest version. The order of the checks is the spec's. */
export function itemStatus(item: ItemDefinition, latest: DocumentVersion | undefined): ItemStatus {
  if (!latest) return "missing";
  if (latest.review) return latest.review.decision;
  if (item.signedBy.length > 0 && !(latest.sentAt && latest.signers.every((s) => s.signedAt))) return "awaiting_signatures";
  return "ready_for_review";
}

export interface Summary {
  state: FileState;
  readyItems: number;
  acceptedItems: number;
}

/** The file's state and the counts on the reviewer's list. Each change stores all three. */
export function summarize(file: ComplianceFile): Summary {
  const statuses = ITEMS.map((item) => itemStatus(item, versionsOf(file, item.key)[0]));
  const readyItems = statuses.filter((s) => s === "ready_for_review").length;
  const acceptedItems = statuses.filter((s) => s === "accepted").length;
  let state: FileState = "waiting";
  if (file.checklist?.approvedAt) state = "approved";
  else if (acceptedItems === ITEMS.length) state = "ready_to_approve";
  else if (readyItems > 0) state = "needs_review";
  return { state, readyItems, acceptedItems };
}
```

- [ ] **Step 5: Write the input checks**

Create `services/compliance-node/src/domain/input.ts`:

```ts
// What may come in: an uploaded file and a reviewer's decision. Pure functions.
import type { ReviewDecision } from "./checklist.js";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_NAME = 200;
const MAX_REASON = 500;

export interface Problem {
  field: string;
  message: string;
}

/** Input that can't be used. Its message is the first problem's, ready to show. */
export class Invalid extends Error {
  constructor(readonly problems: Problem[]) {
    super(problems[0]!.message);
    this.name = "Invalid";
  }
}

const SIGNATURES: readonly [contentType: string, firstBytes: Buffer][] = [
  ["application/pdf", Buffer.from("%PDF-")],
  ["image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ["image/jpeg", Buffer.from([0xff, 0xd8, 0xff])],
];

/** The type a file's first bytes say it is. The browser's type and the file's name decide nothing. */
function contentTypeOf(content: Buffer): string | undefined {
  return SIGNATURES.find(([, firstBytes]) => content.subarray(0, firstBytes.length).equals(firstBytes))?.[0];
}

/** The name without any folder path or control characters. */
function cleanName(fileName: string): string {
  const afterFolders = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  return afterFolders.replace(/\p{Cc}/gu, "").trim();
}

const characters = (text: string) => Array.from(text).length;

/** The name and type to store, or Invalid with every problem. */
export function checkUpload(upload: { fileName: string; content: Buffer }): { fileName: string; contentType: string } {
  const problems: Problem[] = [];
  const { length } = upload.content;
  const contentType = contentTypeOf(upload.content);
  if (length === 0) problems.push({ field: "content", message: "The file is empty." });
  else if (length > MAX_DOCUMENT_BYTES) problems.push({ field: "content", message: "The file is larger than 10 MB." });
  else if (!contentType) problems.push({ field: "content", message: "Upload a PDF, PNG or JPEG file." });

  const fileName = cleanName(upload.fileName);
  if (!fileName || characters(fileName) > MAX_NAME) {
    problems.push({ field: "fileName", message: `Use a file name of 1 to ${MAX_NAME} characters.` });
  }

  if (problems.length > 0) throw new Invalid(problems);
  return { fileName, contentType: contentType! };
}

/** A reviewer's decision; only a rejection has a reason. */
export interface Verdict {
  decision: ReviewDecision;
  reason?: string;
}

export function checkVerdict({ decision, reason }: Verdict): Verdict {
  if (decision === "accepted") return { decision };
  const trimmed = (reason ?? "").trim();
  if (!trimmed) throw new Invalid([{ field: "reason", message: "Give a reason." }]);
  if (characters(trimmed) > MAX_REASON) throw new Invalid([{ field: "reason", message: `Use at most ${MAX_REASON} characters.` }]);
  return { decision, reason: trimmed };
}
```

- [ ] **Step 6: Write the changes**

Create `services/compliance-node/src/domain/changes.ts`:

```ts
// The rules for changing a transaction's file (ADR-011). Each decide… function looks at the file as it stands and
// answers the change to make, or undefined when the request repeats what is already so. It throws Refused or
// NotInFile when the change is not allowed. Pure functions: the store runs them under the file's lock.
import {
  ITEMS,
  itemDefinition,
  summarize,
  versionsOf,
  type Checklist,
  type ComplianceFile,
  type DocumentVersion,
  type ItemDefinition,
  type Review,
  type Signer,
  type SignerRole,
} from "./checklist.js";
import type { Verdict } from "./input.js";

/** What the rules need to know about the transaction, read from transaction-go just before the change. */
export interface TransactionFacts {
  active: boolean;
  address: string;
  /** YYYY-MM-DD */
  closingDate: string;
  /** Its buyers and sellers. */
  parties: { role: SignerRole; name: string }[];
}

/** Who makes the change, when, and ids for what it creates. */
export interface Stamp {
  by: string;
  at: string;
  newId: () => string;
}

/** An upload already stored under objectKey, waiting for its row. */
export type NewDocument = Pick<DocumentVersion, "id" | "item" | "fileName" | "contentType" | "sizeBytes" | "sha256" | "objectKey">;

export type Change =
  | { kind: "upload"; document: DocumentVersion }
  | { kind: "generate"; checklist: Checklist; address: string; closingDate: string }
  | { kind: "send"; documentId: string; envelopeId: string; sentBy: string; sentAt: string; signers: Signer[] }
  | { kind: "sign"; documentId: string; signerId: string; signedAt: string; recordedBy: string }
  | { kind: "review"; documentId: string; reviewId: string; review: Review }
  | { kind: "approve"; approvedBy: string; approvedAt: string };

/** The rules don't allow it. The message is for the user. */
export class Refused extends Error {}
/** The file has no such document or signer. */
export class NotInFile extends Error {}

function refuseIfInactive(facts: TransactionFacts): void {
  if (!facts.active) throw new Refused("This transaction is not active, so its documents can't change.");
}

function refuseIfLocked(file: ComplianceFile, facts: TransactionFacts): void {
  refuseIfInactive(facts);
  if (file.checklist?.approvedAt) throw new Refused("This file is approved, so its documents can't change.");
}

function requireChecklist(file: ComplianceFile): Checklist {
  if (!file.checklist) throw new Refused("Generate the checklist first.");
  return file.checklist;
}

function findDocument(file: ComplianceFile, documentId: string): DocumentVersion {
  const document = file.versions.find((v) => v.id === documentId);
  if (!document) throw new NotInFile(`document ${documentId} not found`);
  return document;
}

function requireLatest(file: ComplianceFile, document: DocumentVersion, instead: "Send" | "Review"): void {
  if (versionsOf(file, document.item)[0]!.id !== document.id) throw new Refused(`A newer version was uploaded. ${instead} that one.`);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Everybody who signs the item, in its order of roles. */
function partiesToSign(item: ItemDefinition, facts: TransactionFacts) {
  return item.signedBy.flatMap((role) => facts.parties.filter((p) => p.role === role));
}

function missingSignatures(document: DocumentVersion, facts: TransactionFacts): number {
  const item = itemDefinition(document.item);
  if (item.signedBy.length === 0) return 0;
  return document.sentAt ? document.signers.filter((s) => !s.signedAt).length : partiesToSign(item, facts).length;
}

export function decideUpload(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp, upload: NewDocument): Change | undefined {
  refuseIfLocked(file, facts);
  const latest = versionsOf(file, upload.item)[0];
  if (latest?.sha256 === upload.sha256) {
    if (latest.review?.decision === "rejected") throw new Refused("This is the file that was rejected. Upload a corrected one.");
    return undefined;
  }
  const version = (latest?.version ?? 0) + 1;
  return { kind: "upload", document: { ...upload, version, uploadedBy: stamp.by, uploadedAt: stamp.at, signers: [] } };
}

export function decideGenerate(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp): Change | undefined {
  if (file.checklist) return undefined;
  refuseIfInactive(facts);
  return {
    kind: "generate",
    checklist: { generatedBy: stamp.by, generatedAt: stamp.at },
    address: facts.address,
    closingDate: facts.closingDate,
  };
}

export function decideSend(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp, documentId: string): Change | undefined {
  refuseIfLocked(file, facts);
  const document = findDocument(file, documentId);
  requireChecklist(file);
  const item = itemDefinition(document.item);
  if (item.signedBy.length === 0) throw new Refused(`${item.title} doesn't need signatures.`);
  requireLatest(file, document, "Send");
  if (document.sentAt) return undefined;
  const signers = partiesToSign(item, facts).map(({ role, name }) => ({ id: stamp.newId(), role, name }));
  return { kind: "send", documentId, envelopeId: stamp.newId(), sentBy: stamp.by, sentAt: stamp.at, signers };
}

export function decideSignature(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp, signerId: string): Change | undefined {
  refuseIfLocked(file, facts);
  const document = file.versions.find((v) => v.signers.some((s) => s.id === signerId));
  if (!document) throw new NotInFile(`signer ${signerId} not found`);
  requireLatest(file, document, "Send");
  if (document.signers.find((s) => s.id === signerId)!.signedAt) return undefined;
  return { kind: "sign", documentId: document.id, signerId, signedAt: stamp.at, recordedBy: stamp.by };
}

export function decideReview(
  file: ComplianceFile,
  facts: TransactionFacts,
  stamp: Stamp,
  documentId: string,
  verdict: Verdict,
): Change | undefined {
  refuseIfLocked(file, facts);
  const document = findDocument(file, documentId);
  requireChecklist(file);
  requireLatest(file, document, "Review");
  if (document.review?.decision === verdict.decision && document.review.reason === verdict.reason) return undefined;
  const missing = missingSignatures(document, facts);
  if (verdict.decision === "accepted" && missing > 0) {
    throw new Refused(`Waiting for ${plural(missing, "more signature", "more signatures")}.`);
  }
  return { kind: "review", documentId, reviewId: stamp.newId(), review: { ...verdict, reviewerId: stamp.by, decidedAt: stamp.at } };
}

export function decideApproval(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp): Change | undefined {
  if (requireChecklist(file).approvedAt) return undefined;
  refuseIfInactive(facts);
  const open = ITEMS.length - summarize(file).acceptedItems;
  if (open > 0) throw new Refused(`${plural(open, "item is", "items are")} not accepted yet.`);
  return { kind: "approve", approvedBy: stamp.by, approvedAt: stamp.at };
}

const withDocument = (file: ComplianceFile, documentId: string, update: (v: DocumentVersion) => DocumentVersion): ComplianceFile => ({
  ...file,
  versions: file.versions.map((v) => (v.id === documentId ? update(v) : v)),
});

/** The file as it stands after the change. The store writes the same change to its tables. */
export function applyChange(file: ComplianceFile, change: Change): ComplianceFile {
  switch (change.kind) {
    case "upload":
      return { ...file, versions: [change.document, ...file.versions] };
    case "generate":
      return { ...file, checklist: change.checklist };
    case "send":
      return withDocument(file, change.documentId, (v) => ({ ...v, sentAt: change.sentAt, signers: change.signers }));
    case "sign": {
      const { signerId, signedAt, recordedBy } = change;
      return withDocument(file, change.documentId, (v) => ({
        ...v,
        signers: v.signers.map((s) => (s.id === signerId ? { ...s, signedAt, recordedBy } : s)),
      }));
    }
    case "review":
      return withDocument(file, change.documentId, (v) => ({ ...v, review: change.review }));
    case "approve":
      return { ...file, checklist: { ...file.checklist!, approvedBy: change.approvedBy, approvedAt: change.approvedAt } };
  }
}

/** The audit trail's words for a change, given the file after it. File names stay out: they can be personal. */
export function describeChange(file: ComplianceFile, change: Change): { action: string; details: Record<string, string> } {
  const named = (document: DocumentVersion) => ({ item: itemDefinition(document.item).title, version: String(document.version) });
  switch (change.kind) {
    case "upload":
      return { action: "document.upload", details: { ...named(change.document), sha256: change.document.sha256 } };
    case "generate":
      return { action: "checklist.generate", details: {} };
    case "send":
      return {
        action: "signature.request",
        details: { ...named(findDocument(file, change.documentId)), signers: String(change.signers.length) },
      };
    case "sign": {
      const document = findDocument(file, change.documentId);
      return {
        action: "signature.record",
        details: { ...named(document), signer: document.signers.find((s) => s.id === change.signerId)!.name },
      };
    }
    case "review": {
      const { decision, reason } = change.review;
      const details = named(findDocument(file, change.documentId));
      return decision === "accepted" ? { action: "document.accept", details } : { action: "document.reject", details: { ...details, reason: reason ?? "" } };
    }
    case "approve":
      return { action: "checklist.approve", details: {} };
  }
}
```

- [ ] **Step 7: Gate the rules as critical logic, and keep the builders out of the build**

Replace `services/compliance-node/jest.config.js` with:

```js
import { jestConfig } from "../../jest.base.js";

export default jestConfig({
  exclude: ["src/main.ts", "src/test-files.ts"],
  integration: ["src/storage.ts", "src/audit-store.ts"],
  // The compliance rules are critical logic: 90% (doc quality gate).
  critical: { "./src/domain/": 90 },
});
```

Replace `services/compliance-node/tsconfig.build.json` with:

```json
{
  "extends": "./tsconfig.json",
  "exclude": ["src/**/*.test.ts", "src/test-files.ts"]
}
```

- [ ] **Step 8: Run the tests and lint**

Run: `npm test -w @brokerflow/compliance-node && npm run lint -w @brokerflow/compliance-node`
Expected: PASS. `src/domain` is above 90%.

- [ ] **Step 9: Commit**

```bash
git add services/compliance-node/src/domain services/compliance-node/src/test-files.ts services/compliance-node/jest.config.js services/compliance-node/tsconfig.build.json
git commit -m "feat(compliance): the checklist, signature and review rules" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The tables and the store

**Files:**
- Create: `services/compliance-node/migrations/1797379200000_documents-and-reviews.sql`
- Create: `services/compliance-node/src/file-store.ts`
- Modify: `services/compliance-node/src/audit-store.ts`, `services/compliance-node/jest.config.js`
- Test: `services/compliance-node/src/file-store.test.ts`, `services/compliance-node/src/migrations.test.ts`

**Interfaces:**
- Consumes: `applyChange`, `describeChange`, `Change` (`domain/changes.ts`); `summarize`, `ComplianceFile`, `FileState`, … (`domain/checklist.ts`); the builders in `test-files.ts` (Task 3).
- Produces (`audit-store.ts`): `insertAuditEvent(client: Pick<pg.ClientBase, "query">, event: AuditEvent): Promise<void>`.
- Produces (`file-store.ts`):
  - `interface Actor { id: string; role?: string; requestId?: string; correlationId?: string; traceId?: string }`
  - `interface FileSummary { transactionId; address; closingDate; state: FileState; readyItems: number; acceptedItems: number }`
  - `interface StoredDocument { fileName; contentType; objectKey }`
  - `class FileStore` with `load(transactionId): Promise<ComplianceFile>`; `change(transactionId, actor, decide: (file: ComplianceFile, at: string) => Change | undefined): Promise<{ file: ComplianceFile; changed: boolean }>`; `document(transactionId, documentId): Promise<StoredDocument | undefined>`; `list(state: FileState | undefined, page, pageSize): Promise<{ items: FileSummary[]; total: number }>`.

- [ ] **Step 1: Write the failing migration tests**

In `services/compliance-node/src/migrations.test.ts`, replace:

```ts
    expect(rows.map((r) => r.table_name)).toEqual(["audit_events", "checklists", "documents", "pgmigrations", "reviews"]);
  });

  it("keeps one row per document version", async () => {
    const insert = `INSERT INTO compliance.documents (id, transaction_id, name, content_type, object_key, version, uploaded_by)
      VALUES (gen_random_uuid(), 't-1', 'disclosure.pdf', 'application/pdf', $1, $2, 'u-casey')`;
    await client.query(insert, ["t-1/disclosure.pdf/1", 1]);
    await client.query(insert, ["t-1/disclosure.pdf/2", 2]);
    await expect(client.query(insert, ["t-1/disclosure.pdf/2b", 2])).rejects.toThrow(/unique/i);
  });

  it("allows only known review states", async () => {
    await expect(
      client.query("INSERT INTO compliance.reviews (id, transaction_id, status) VALUES (gen_random_uuid(), 't-1', 'maybe')"),
    ).rejects.toThrow(/check constraint/i);
  });
```

with:

```ts
    expect(rows.map((r) => r.table_name)).toEqual([
      "audit_events",
      "checklists",
      "documents",
      "envelopes",
      "pgmigrations",
      "reviews",
      "signers",
    ]);
  });

  const transaction = randomUUID();
  const insertDocument = (id: string, version: number, over: { item?: string; type?: string; bytes?: number } = {}) =>
    client.query(
      `INSERT INTO compliance.documents
         (id, transaction_id, item, version, file_name, content_type, size_bytes, sha256, object_key, uploaded_by, uploaded_at)
       VALUES ($1, $2, $3, $4, 'a.pdf', $5, $6, 'abc', $7, 'u-casey', now())`,
      [id, transaction, over.item ?? "loan_approval", version, over.type ?? "application/pdf", over.bytes ?? 10, `transactions/${transaction}/${id}`],
    );

  it("keeps one row per version of an item", async () => {
    await insertDocument(randomUUID(), 1);
    await insertDocument(randomUUID(), 2);
    await insertDocument(randomUUID(), 1, { item: "appraisal_report" });
    await expect(insertDocument(randomUUID(), 2)).rejects.toThrow(/unique/i);
  });

  it.each([
    ["an unknown item", { item: "selfie" }],
    ["another type of file", { type: "text/html" }],
    ["an empty file", { bytes: 0 }],
    ["a file over 10 MB", { bytes: 10 * 1024 * 1024 + 1 }],
  ])("refuses %s", async (_name, over) => {
    await expect(insertDocument(randomUUID(), 9, over)).rejects.toThrow(/check constraint/i);
  });

  it("allows only known decisions, and a rejection only with a reason", async () => {
    const id = randomUUID();
    await insertDocument(id, 3);
    const review = (decision: string, reason: string | null) =>
      client.query(
        `INSERT INTO compliance.reviews (id, document_id, decision, reason, reviewer_id, decided_at)
         VALUES (gen_random_uuid(), $1, $2, $3, 'u-compliance', now())`,
        [id, decision, reason],
      );
    await review("accepted", null);
    await review("rejected", "Blurred");
    await expect(review("maybe", "x")).rejects.toThrow(/check constraint/i);
    await expect(review("rejected", null)).rejects.toThrow(/check constraint/i);
  });

  it("is approved exactly when somebody approved it", async () => {
    const checklist = (state: string, approvedBy: string | null) =>
      client.query(
        `INSERT INTO compliance.checklists
           (transaction_id, address, closing_date, generated_by, generated_at, approved_by, approved_at, state, ready_items, accepted_items)
         VALUES (gen_random_uuid(), '12 Harbour St', '2027-02-15', 'u-casey', now(), $2, CASE WHEN $2::text IS NULL THEN NULL ELSE now() END, $1, 0, 0)`,
        [state, approvedBy],
      );
    await checklist("waiting", null);
    await checklist("approved", "u-compliance");
    await expect(checklist("approved", null)).rejects.toThrow(/check constraint/i);
    await expect(checklist("waiting", "u-compliance")).rejects.toThrow(/check constraint/i);
  });
```

- [ ] **Step 2: Write the failing store tests**

Create `services/compliance-node/src/file-store.test.ts`:

```ts
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { compliance } from "@brokerflow/contracts";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";
import { AuditStore } from "./audit-store.js";
import { decideApproval, decideGenerate, decideReview, decideSend, decideSignature, decideUpload, Refused, type Change } from "./domain/changes.js";
import { ITEMS, type ComplianceFile, type ItemKey } from "./domain/checklist.js";
import { FileStore, type Actor } from "./file-store.js";
import { facts, latest, newDocument, stamp } from "./test-files.js";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const casey: Actor = { id: "u-coordinator", role: "coordinator", requestId: "r-1", correlationId: "c-1", traceId: "0af7651916cd43dd8448eb211c80319c" };
const morgan: Actor = { id: "u-compliance", role: "compliance" };

/** The same versions in the same order, whichever way the file was built. */
const sorted = (file: ComplianceFile): ComplianceFile => ({
  ...file,
  versions: [...file.versions].sort((a, b) => a.item.localeCompare(b.item) || a.version - b.version),
});

(containersDisabled ? describe.skip : describe)("FileStore on Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let store: FileStore;

  beforeAll(async () => {
    postgres = await startPostgres();
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query("CREATE SCHEMA compliance");
    await admin.end();
    await migrate(postgres.url, MIGRATIONS, "compliance");
    pool = new pg.Pool({ connectionString: postgres.url, options: "-c search_path=compliance" });
    store = new FileStore(pool);
  });
  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  /** Runs a change and checks that what it answers is what the tables now hold. */
  async function change(transactionId: string, actor: Actor, decide: (file: ComplianceFile, at: string) => Change | undefined) {
    const result = await store.change(transactionId, actor, decide);
    expect(sorted(await store.load(transactionId))).toEqual(sorted(result.file));
    return result;
  }
  const upload = (t: string, item: ItemKey, over: Parameters<typeof newDocument>[1] = {}) =>
    change(t, casey, (file, at) => decideUpload(file, facts(), stamp(casey.id, at), newDocument(item, over)));
  const generate = (t: string, closingDate = "2027-02-15") =>
    change(t, casey, (file, at) => decideGenerate(file, facts({ closingDate }), stamp(casey.id, at)));

  const activity = async (t: string) =>
    (await new AuditStore(pool).list(new compliance.AuditFilter({ resourceType: "transaction", resourceId: t }), 1, 100)).items.reverse();

  it("answers an empty file for a transaction it has never seen", async () => {
    const t = randomUUID();
    expect(await store.load(t)).toEqual({ transactionId: t, versions: [], checklist: undefined });
  });

  it("keeps a file from its first upload to its approval, with an audit event for each change", async () => {
    const t = randomUUID();
    await upload(t, "purchase_agreement", { fileName: "agreement.pdf", contentType: "image/png", sizeBytes: 1234, sha256: "abc" });
    await generate(t);
    for (const item of ITEMS) {
      const file = item.key === "purchase_agreement" ? await store.load(t) : (await upload(t, item.key)).file;
      const { id } = latest(file, item.key);
      if (item.signedBy.length > 0) {
        const sent = await change(t, casey, (f, at) => decideSend(f, facts(), stamp(casey.id, at), id));
        for (const signer of latest(sent.file, item.key).signers) {
          await change(t, casey, (f, at) => decideSignature(f, facts(), stamp(casey.id, at), signer.id));
        }
      }
      await change(t, morgan, (f, at) => decideReview(f, facts(), stamp(morgan.id, at), id, { decision: "accepted" }));
    }
    const approved = await change(t, morgan, (f, at) => decideApproval(f, facts(), stamp(morgan.id, at)));

    expect(approved.file.checklist).toMatchObject({ generatedBy: "u-coordinator", approvedBy: "u-compliance" });
    expect(latest(approved.file, "purchase_agreement")).toMatchObject({
      fileName: "agreement.pdf",
      contentType: "image/png",
      sizeBytes: 1234,
      sha256: "abc",
      signers: [{ name: "Alex Buyer", recordedBy: "u-coordinator" }, { name: "Blake Buyer" }, { name: "Sam Seller" }],
      review: { decision: "accepted", reviewerId: "u-compliance" },
    });
    expect(await store.list("approved", 1, 100)).toMatchObject({
      items: expect.arrayContaining([
        { transactionId: t, address: "12 Harbour St", closingDate: "2027-02-15", state: "approved", readyItems: 0, acceptedItems: 6 },
      ]),
    });

    const events = await activity(t);
    const count = (action: string) => events.filter((e) => e.action === action).length;
    expect(["document.upload", "checklist.generate", "signature.request", "signature.record", "document.accept", "checklist.approve"].map(count)).toEqual([6, 1, 3, 8, 6, 1]);
    expect(events[0]).toMatchObject({
      source: "compliance-node",
      actorId: "u-coordinator",
      role: "coordinator",
      action: "document.upload",
      outcome: compliance.AuditOutcome.SUCCESS,
      details: { item: "Purchase agreement", version: "1", sha256: "abc" },
      requestId: "r-1",
      correlationId: "c-1",
      traceId: "0af7651916cd43dd8448eb211c80319c",
    });
  });

  it("keeps every decision, and answers the latest", async () => {
    const t = randomUUID();
    await generate(t);
    const { id } = latest((await upload(t, "loan_approval")).file, "loan_approval");
    const review = (verdict: Parameters<typeof decideReview>[4]) =>
      change(t, morgan, (f, at) => decideReview(f, facts(), stamp(morgan.id, at), id, verdict));
    await review({ decision: "accepted" });
    const rejected = await review({ decision: "rejected", reason: "Wrong lender" });
    expect(latest(rejected.file, "loan_approval").review).toMatchObject({ decision: "rejected", reason: "Wrong lender" });
    const { rows } = await pool.query("SELECT decision FROM reviews WHERE document_id = $1 ORDER BY decided_at", [id]);
    expect(rows).toEqual([{ decision: "accepted" }, { decision: "rejected" }]);
  });

  it("a repeat changes nothing and records nothing", async () => {
    const t = randomUUID();
    await upload(t, "loan_approval", { sha256: "same" });
    const again = await upload(t, "loan_approval", { sha256: "same" });
    expect(again.changed).toBe(false);
    expect(again.file.versions).toHaveLength(1);
    expect(await activity(t)).toHaveLength(1);
  });

  it("a refusal changes nothing", async () => {
    const t = randomUUID();
    await upload(t, "loan_approval");
    await expect(store.change(t, casey, (f, at) => decideUpload(f, facts({ active: false }), stamp(casey.id, at), newDocument("loan_approval")))).rejects.toThrow(Refused);
    expect((await store.load(t)).versions).toHaveLength(1);
  });

  it("saves nothing when the audit event can't be saved", async () => {
    const t = randomUUID();
    const unstorable: Actor = { id: "u-\u0000" }; // Postgres text can't hold a NUL
    await expect(store.change(t, unstorable, (f, at) => decideUpload(f, facts(), stamp(casey.id, at), newDocument("loan_approval")))).rejects.toThrow(
      /invalid byte sequence/,
    );
    expect((await store.load(t)).versions).toEqual([]);
  });

  it("runs changes to one file one after the other", async () => {
    const t = randomUUID();
    await Promise.all(
      Array.from({ length: 5 }, () =>
        store.change(t, casey, (file, at) => decideUpload(file, facts(), stamp(casey.id, at), newDocument("loan_approval"))),
      ),
    );
    const versions = (await store.load(t)).versions.map((v) => v.version);
    expect(versions.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("finds a document only under its own transaction", async () => {
    const t = randomUUID();
    const { id, objectKey } = latest((await upload(t, "loan_approval")).file, "loan_approval");
    expect(await store.document(t, id)).toEqual({ fileName: "loan_approval.pdf", contentType: "application/pdf", objectKey });
    expect(await store.document(randomUUID(), id)).toBeUndefined();
    expect(await store.document(t, randomUUID())).toBeUndefined();
  });

  it("lists generated files by closing date, a page at a time, by state", async () => {
    await pool.query("DELETE FROM checklists");
    const [late, soon, ready] = [randomUUID(), randomUUID(), randomUUID()];
    await generate(late, "2027-03-01");
    await generate(soon, "2027-01-20");
    await generate(ready, "2027-02-01");
    await upload(ready, "loan_approval");
    await upload(randomUUID(), "loan_approval"); // not generated: not listed

    const ids = async (...args: Parameters<FileStore["list"]>) => (await store.list(...args)).items.map((f) => f.transactionId);
    expect(await ids(undefined, 1, 20)).toEqual([soon, ready, late]);
    expect(await ids("waiting", 1, 20)).toEqual([soon, late]);
    expect(await ids("approved", 1, 20)).toEqual([]);
    expect(await store.list(undefined, 2, 2)).toMatchObject({ total: 3, items: [{ transactionId: late }] });
    expect(await store.list("needs_review", 1, 20)).toEqual({
      total: 1,
      items: [{ transactionId: ready, address: "12 Harbour St", closingDate: "2027-02-01", state: "needs_review", readyItems: 1, acceptedItems: 0 }],
    });
  });
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `npm test -w @brokerflow/compliance-node -- migrations file-store --coverage=false`
Expected: FAIL: `./file-store.js` does not exist, and the migration tests find the old tables. (Podman must be running. If Testcontainers can't reach it, see the runbook's "Tests that start containers".)

- [ ] **Step 4: Write the migration**

Create `services/compliance-node/migrations/1797379200000_documents-and-reviews.sql`:

```sql
-- Up Migration
-- Documents, the compliance checklist, signatures and reviews (ADR-011).
-- The first migration made documents, checklists and reviews before their design, and nothing ever wrote to them.
DROP TABLE reviews;
DROP TABLE checklists;
DROP TABLE documents;

-- One row per uploaded version, never updated. The bytes are in MinIO under object_key.
CREATE TABLE documents (
    id             uuid        PRIMARY KEY,
    transaction_id uuid        NOT NULL,
    item           text        NOT NULL CHECK (item IN ('purchase_agreement', 'seller_disclosure', 'inspection_report',
                                                        'appraisal_report', 'loan_approval', 'closing_disclosure')),
    version        int         NOT NULL CHECK (version >= 1),
    file_name      text        NOT NULL,
    content_type   text        NOT NULL CHECK (content_type IN ('application/pdf', 'image/png', 'image/jpeg')),
    size_bytes     int         NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
    sha256         text        NOT NULL,
    object_key     text        NOT NULL UNIQUE,
    uploaded_by    text        NOT NULL,
    uploaded_at    timestamptz NOT NULL,
    UNIQUE (transaction_id, item, version)
);

-- One row per transaction, once its checklist is generated. The last three columns are worked out by the rules and
-- stored, so that the reviewer's list can filter and page.
CREATE TABLE checklists (
    transaction_id uuid        PRIMARY KEY,
    address        text        NOT NULL,
    closing_date   date        NOT NULL,
    generated_by   text        NOT NULL,
    generated_at   timestamptz NOT NULL,
    approved_by    text,
    approved_at    timestamptz,
    state          text        NOT NULL CHECK (state IN ('approved', 'ready_to_approve', 'needs_review', 'waiting')),
    ready_items    int         NOT NULL,
    accepted_items int         NOT NULL,
    CHECK ((state = 'approved') = (approved_by IS NOT NULL)),
    CHECK ((state = 'approved') = (approved_at IS NOT NULL))
);
CREATE INDEX checklists_review ON checklists (state, closing_date);

-- A document sent for signature, and who signs it.
CREATE TABLE envelopes (
    id          uuid        PRIMARY KEY,
    document_id uuid        NOT NULL UNIQUE REFERENCES documents (id),
    sent_by     text        NOT NULL,
    sent_at     timestamptz NOT NULL
);

CREATE TABLE signers (
    id          uuid PRIMARY KEY,
    envelope_id uuid NOT NULL REFERENCES envelopes (id),
    position    int  NOT NULL,
    role        text NOT NULL CHECK (role IN ('buyer', 'seller')),
    name        text NOT NULL,
    signed_at   timestamptz,
    recorded_by text,
    UNIQUE (envelope_id, position),
    CHECK ((signed_at IS NULL) = (recorded_by IS NULL))
);

-- One row per decision, never updated: the latest counts.
CREATE TABLE reviews (
    id          uuid        PRIMARY KEY,
    document_id uuid        NOT NULL REFERENCES documents (id),
    decision    text        NOT NULL CHECK (decision IN ('accepted', 'rejected')),
    reason      text,
    reviewer_id text        NOT NULL,
    decided_at  timestamptz NOT NULL,
    CHECK ((decision = 'rejected') = (reason IS NOT NULL))
);
CREATE INDEX reviews_latest ON reviews (document_id, decided_at DESC);

-- Down Migration
DROP TABLE reviews;
DROP TABLE signers;
DROP TABLE envelopes;
DROP TABLE checklists;
DROP TABLE documents;

CREATE TABLE documents (
    id             uuid PRIMARY KEY,
    transaction_id text        NOT NULL,
    name           text        NOT NULL,
    content_type   text        NOT NULL,
    object_key     text        NOT NULL,
    version        int         NOT NULL DEFAULT 1,
    uploaded_by    text        NOT NULL,
    uploaded_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (transaction_id, name, version)
);
CREATE TABLE checklists (
    id             uuid PRIMARY KEY,
    transaction_id text        NOT NULL UNIQUE,
    items          jsonb       NOT NULL DEFAULT '[]',
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE reviews (
    id             uuid PRIMARY KEY,
    transaction_id text NOT NULL,
    status         text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewer_id    text,
    notes          text,
    decided_at     timestamptz
);
```

- [ ] **Step 5: Let another store insert an audit event in its own transaction**

In `services/compliance-node/src/audit-store.ts`, replace:

```ts
  ON CONFLICT (event_id) DO NOTHING`;
```

with:

```ts
  ON CONFLICT (event_id) DO NOTHING`;

/** Inserts one event on the caller's connection, so that it can share the transaction of the change it records. */
export async function insertAuditEvent(client: Pick<pg.ClientBase, "query">, e: AuditEvent): Promise<void> {
  await client.query(INSERT, [
    e.eventId,
    e.occurredAt,
    e.source,
    e.actorId,
    e.role ?? null,
    e.action,
    e.resourceType,
    e.resourceId ?? null,
    OUTCOME_NAMES[e.outcome] ?? null,
    e.details ?? {},
    e.requestId ?? null,
    e.correlationId ?? null,
    e.traceId ?? null,
  ]);
}
```

In `services/compliance-node/src/audit-store.ts`, replace:

```ts
      for (const e of events) {
        await client.query(INSERT, [
          e.eventId,
          e.occurredAt,
          e.source,
          e.actorId,
          e.role ?? null,
          e.action,
          e.resourceType,
          e.resourceId ?? null,
          OUTCOME_NAMES[e.outcome] ?? null,
          e.details ?? {},
          e.requestId ?? null,
          e.correlationId ?? null,
          e.traceId ?? null,
        ]);
      }
```

with:

```ts
      for (const event of events) await insertAuditEvent(client, event);
```

- [ ] **Step 6: Write the store**

Create `services/compliance-node/src/file-store.ts`:

```ts
// A transaction's file in Postgres: documents, checklist, signatures and reviews (ADR-011).
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { compliance } from "@brokerflow/contracts";
import { insertAuditEvent } from "./audit-store.js";
import { applyChange, describeChange, type Change } from "./domain/changes.js";
import {
  summarize,
  type Checklist,
  type ComplianceFile,
  type DocumentVersion,
  type FileState,
  type ItemKey,
  type ReviewDecision,
  type SignerRole,
} from "./domain/checklist.js";

/** Who asked for a change, for the audit trail. */
export interface Actor {
  id: string;
  role?: string;
  requestId?: string;
  correlationId?: string;
  traceId?: string;
}

/** A row of the reviewer's list. */
export interface FileSummary {
  transactionId: string;
  address: string;
  /** YYYY-MM-DD */
  closingDate: string;
  state: FileState;
  readyItems: number;
  acceptedItems: number;
}

export interface StoredDocument {
  fileName: string;
  contentType: string;
  objectKey: string;
}

interface DocumentRow {
  id: string;
  item: ItemKey;
  version: number;
  file_name: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  object_key: string;
  uploaded_by: string;
  uploaded_at: Date;
  sent_at: Date | null;
  decision: ReviewDecision | null;
  reason: string | null;
  reviewer_id: string | null;
  decided_at: Date | null;
}

interface SignerRow {
  document_id: string;
  id: string;
  role: SignerRole;
  name: string;
  signed_at: Date | null;
  recorded_by: string | null;
}

interface ChecklistRow {
  generated_by: string;
  generated_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
}

interface SummaryRow {
  transaction_id: string;
  address: string;
  closing_date: string;
  state: FileState;
  ready_items: number;
  accepted_items: number;
}

/** Every version with the time it was sent for signature and the latest decision on it. */
const DOCUMENTS = `
  SELECT d.id, d.item, d.version, d.file_name, d.content_type, d.size_bytes, d.sha256, d.object_key, d.uploaded_by, d.uploaded_at,
         e.sent_at, r.decision, r.reason, r.reviewer_id, r.decided_at
  FROM documents d
  LEFT JOIN envelopes e ON e.document_id = d.id
  LEFT JOIN LATERAL (
    SELECT decision, reason, reviewer_id, decided_at FROM reviews WHERE document_id = d.id ORDER BY decided_at DESC LIMIT 1
  ) r ON true
  WHERE d.transaction_id = $1
  ORDER BY d.item, d.version DESC`;

const SIGNERS = `
  SELECT e.document_id, s.id, s.role, s.name, s.signed_at, s.recorded_by
  FROM signers s
  JOIN envelopes e ON e.id = s.envelope_id
  JOIN documents d ON d.id = e.document_id
  WHERE d.transaction_id = $1
  ORDER BY e.id, s.position`;

const CHECKLIST = "SELECT generated_by, generated_at, approved_by, approved_at FROM checklists WHERE transaction_id = $1";

const iso = (date: Date | null) => date?.toISOString();

function toVersion(row: DocumentRow, signers: SignerRow[]): DocumentVersion {
  return {
    id: row.id,
    item: row.item,
    version: row.version,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    objectKey: row.object_key,
    uploadedBy: row.uploaded_by,
    uploadedAt: row.uploaded_at.toISOString(),
    sentAt: iso(row.sent_at),
    signers: signers
      .filter((s) => s.document_id === row.id)
      .map((s) => ({ id: s.id, role: s.role, name: s.name, signedAt: iso(s.signed_at), recordedBy: s.recorded_by ?? undefined })),
    review: row.decision
      ? { decision: row.decision, reason: row.reason ?? undefined, reviewerId: row.reviewer_id!, decidedAt: row.decided_at!.toISOString() }
      : undefined,
  };
}

const toChecklist = (row: ChecklistRow): Checklist => ({
  generatedBy: row.generated_by,
  generatedAt: row.generated_at.toISOString(),
  approvedBy: row.approved_by ?? undefined,
  approvedAt: iso(row.approved_at),
});

async function readFile(client: pg.ClientBase, transactionId: string): Promise<ComplianceFile> {
  const documents = await client.query<DocumentRow>(DOCUMENTS, [transactionId]);
  const signers = await client.query<SignerRow>(SIGNERS, [transactionId]);
  const checklist = await client.query<ChecklistRow>(CHECKLIST, [transactionId]);
  return {
    transactionId,
    versions: documents.rows.map((row) => toVersion(row, signers.rows)),
    checklist: checklist.rows[0] && toChecklist(checklist.rows[0]),
  };
}

/** Writes one change to its own table. Generating also writes the checklist's row. */
async function writeChange(client: pg.ClientBase, file: ComplianceFile, change: Change): Promise<void> {
  const { transactionId } = file;
  switch (change.kind) {
    case "upload": {
      const d = change.document;
      await client.query(
        `INSERT INTO documents
           (id, transaction_id, item, version, file_name, content_type, size_bytes, sha256, object_key, uploaded_by, uploaded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [d.id, transactionId, d.item, d.version, d.fileName, d.contentType, d.sizeBytes, d.sha256, d.objectKey, d.uploadedBy, d.uploadedAt],
      );
      return;
    }
    case "generate": {
      const { state, readyItems, acceptedItems } = summarize(file);
      const { generatedBy, generatedAt } = change.checklist;
      await client.query(
        `INSERT INTO checklists
           (transaction_id, address, closing_date, generated_by, generated_at, state, ready_items, accepted_items)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [transactionId, change.address, change.closingDate, generatedBy, generatedAt, state, readyItems, acceptedItems],
      );
      return;
    }
    case "send":
      await client.query("INSERT INTO envelopes (id, document_id, sent_by, sent_at) VALUES ($1, $2, $3, $4)", [
        change.envelopeId,
        change.documentId,
        change.sentBy,
        change.sentAt,
      ]);
      for (const [position, signer] of change.signers.entries()) {
        await client.query("INSERT INTO signers (id, envelope_id, position, role, name) VALUES ($1, $2, $3, $4, $5)", [
          signer.id,
          change.envelopeId,
          position,
          signer.role,
          signer.name,
        ]);
      }
      return;
    case "sign":
      await client.query("UPDATE signers SET signed_at = $2, recorded_by = $3 WHERE id = $1", [change.signerId, change.signedAt, change.recordedBy]);
      return;
    case "review": {
      const { decision, reason, reviewerId, decidedAt } = change.review;
      await client.query("INSERT INTO reviews (id, document_id, decision, reason, reviewer_id, decided_at) VALUES ($1, $2, $3, $4, $5, $6)", [
        change.reviewId,
        change.documentId,
        decision,
        reason ?? null,
        reviewerId,
        decidedAt,
      ]);
      return;
    }
    case "approve":
      return; // Only the checklist's own row changes: see writeSummary.
  }
}

/** Brings the checklist's stored state and counts up to date. Does nothing before the checklist exists. */
async function writeSummary(client: pg.ClientBase, file: ComplianceFile): Promise<void> {
  const { state, readyItems, acceptedItems } = summarize(file);
  await client.query(
    `UPDATE checklists SET state = $2, ready_items = $3, accepted_items = $4, approved_by = $5, approved_at = $6 WHERE transaction_id = $1`,
    [file.transactionId, state, readyItems, acceptedItems, file.checklist?.approvedBy ?? null, file.checklist?.approvedAt ?? null],
  );
}

export class FileStore {
  constructor(private readonly pool: pg.Pool) {}

  /** The file as it stands, read from one snapshot. */
  load(transactionId: string): Promise<ComplianceFile> {
    return this.inTransaction("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", (client) => readFile(client, transactionId));
  }

  /**
   * Runs one change. It takes a lock on the transaction's id first, so changes to one file run one after the other,
   * even before the file has a row. Then it reads the file, asks decide what to do, and writes the change, the
   * checklist's counts and the audit event together. When decide answers undefined or throws, nothing is written.
   */
  change(
    transactionId: string,
    actor: Actor,
    decide: (file: ComplianceFile, at: string) => Change | undefined,
  ): Promise<{ file: ComplianceFile; changed: boolean }> {
    return this.inTransaction("BEGIN", async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [transactionId]);
      // The database's clock, read after the lock: one clock for every copy of the service.
      const clock = await client.query<{ at: Date }>("SELECT clock_timestamp() AS at");
      const at = clock.rows[0]!.at.toISOString();

      const file = await readFile(client, transactionId);
      const change = decide(file, at);
      if (!change) return { file, changed: false };

      const next = applyChange(file, change);
      await writeChange(client, next, change);
      await writeSummary(client, next);
      const { action, details } = describeChange(next, change);
      await insertAuditEvent(
        client,
        new compliance.AuditEvent({
          eventId: randomUUID(),
          occurredAt: at,
          source: "compliance-node",
          actorId: actor.id,
          role: actor.role,
          action,
          resourceType: "transaction",
          resourceId: transactionId,
          outcome: compliance.AuditOutcome.SUCCESS,
          details,
          requestId: actor.requestId,
          correlationId: actor.correlationId,
          traceId: actor.traceId,
        }),
      );
      return { file: next, changed: true };
    });
  }

  /** Where one version's bytes are, if the transaction has that document. */
  async document(transactionId: string, documentId: string): Promise<StoredDocument | undefined> {
    const { rows } = await this.pool.query<{ file_name: string; content_type: string; object_key: string }>(
      "SELECT file_name, content_type, object_key FROM documents WHERE id = $1 AND transaction_id = $2",
      [documentId, transactionId],
    );
    const row = rows[0];
    return row && { fileName: row.file_name, contentType: row.content_type, objectKey: row.object_key };
  }

  /** Generated checklists, soonest closing date first. */
  async list(state: FileState | undefined, page: number, pageSize: number): Promise<{ items: FileSummary[]; total: number }> {
    const where = state ? "WHERE state = $1" : "";
    const params = state ? [state] : [];
    const n = params.length;
    const [count, rows] = await Promise.all([
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM checklists ${where}`, params),
      this.pool.query<SummaryRow>(
        `SELECT transaction_id, address, closing_date::text AS closing_date, state, ready_items, accepted_items
         FROM checklists ${where} ORDER BY closing_date, transaction_id LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    const items = rows.rows.map((r) => ({
      transactionId: r.transaction_id,
      address: r.address,
      closingDate: r.closing_date,
      state: r.state,
      readyItems: r.ready_items,
      acceptedItems: r.accepted_items,
    }));
    return { items, total: count.rows[0]!.total };
  }

  private async inTransaction<T>(begin: string, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(begin);
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined); // the first error is the one to report
      throw err;
    } finally {
      client.release();
    }
  }
}
```

In `services/compliance-node/jest.config.js`, replace:

```js
  integration: ["src/storage.ts", "src/audit-store.ts"],
```

with:

```js
  integration: ["src/storage.ts", "src/audit-store.ts", "src/file-store.ts"],
```

- [ ] **Step 7: Run the tests and lint**

Run: `npm test -w @brokerflow/compliance-node && npm run lint -w @brokerflow/compliance-node`
Expected: PASS, the existing `AuditStore` tests included.

- [ ] **Step 8: Commit**

```bash
git add services/compliance-node/migrations/1797379200000_documents-and-reviews.sql services/compliance-node/src/file-store.ts services/compliance-node/src/file-store.test.ts services/compliance-node/src/audit-store.ts services/compliance-node/src/migrations.test.ts services/compliance-node/jest.config.js
git commit -m "feat(compliance): store documents, signatures and reviews with their audit events" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Files in MinIO

**Files:**
- Modify: `services/compliance-node/src/storage.ts`
- Test: `services/compliance-node/src/storage.test.ts`

**Interfaces:**
- Produces: `DocumentStorage` gains `put(key: string, content: Buffer, contentType: string): Promise<void>`, `get(key: string): Promise<Buffer>` and `remove(key: string): Promise<void>`. `createDocumentStorage(options, { timeoutMs = 3000, fileTimeoutMs = 15_000 })`.

- [ ] **Step 1: Write the failing tests**

In `services/compliance-node/src/storage.test.ts`, replace:

```ts
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
```

with:

```ts
import { randomBytes } from "node:crypto";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
```

The existing unreachable-store test never reaches the network: `b` is not a valid bucket name, so the client refuses it first. Give it a valid one, and cover the new calls.

In `services/compliance-node/src/storage.test.ts`, replace:

```ts
describe("document storage check, unreachable store", () => {
  it("fails within the timeout", async () => {
    const storage = createDocumentStorage(
      { endPoint: "127.0.0.1", port: 1, useSSL: false, accessKey: "a", secretKey: "s", bucket: "b" },
      { timeoutMs: 2000 },
    );
    await expect(storage.check()).rejects.toThrow();
  });
});
```

with:

```ts
describe("document storage, unreachable store", () => {
  const options = { endPoint: "127.0.0.1", port: 1, useSSL: false, accessKey: "a", secretKey: "s", bucket: "documents" };

  it("fails every call within the timeout", async () => {
    const storage = createDocumentStorage(options, { timeoutMs: 2000, fileTimeoutMs: 2000 });
    await expect(storage.check()).rejects.toThrow(/ECONNREFUSED/);
    await expect(storage.put("a", Buffer.from("x"), "application/pdf")).rejects.toThrow(/ECONNREFUSED/);
    await expect(storage.get("a")).rejects.toThrow(/ECONNREFUSED/);
    await expect(storage.remove("a")).rejects.toThrow(/ECONNREFUSED/);
  });

  it("gives up on a store that accepts the connection and never answers", async () => {
    const sockets: Socket[] = [];
    const silent = createServer((socket) => void sockets.push(socket)).listen(0, "127.0.0.1");
    await new Promise((resolve) => silent.once("listening", resolve));
    try {
      const storage = createDocumentStorage({ ...options, port: (silent.address() as AddressInfo).port }, { fileTimeoutMs: 100 });
      await expect(storage.put("a", Buffer.from("x"), "application/pdf")).rejects.toThrow("object store did not answer within 100 ms");
    } finally {
      for (const socket of sockets) socket.destroy();
      silent.close();
    }
  });
});
```

In `services/compliance-node/src/storage.test.ts`, replace:

```ts
  it("fails when the credentials are wrong", async () => {
```

with:

```ts
  it("stores a 10 MB file with its type, reads it back unchanged, and removes it", async () => {
    const storage = createDocumentStorage({ ...options(), bucket: "brokerflow-documents" });
    const content = randomBytes(10 * 1024 * 1024);
    await storage.put("transactions/t-1/d-1", content, "application/pdf");
    expect((await storage.get("transactions/t-1/d-1")).equals(content)).toBe(true);
    const { metaData } = await new Client(options()).statObject("brokerflow-documents", "transactions/t-1/d-1");
    expect(metaData["content-type"]).toBe("application/pdf");

    await storage.remove("transactions/t-1/d-1");
    await expect(storage.get("transactions/t-1/d-1")).rejects.toThrow();
  });

  it("fails when the credentials are wrong", async () => {
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w @brokerflow/compliance-node -- storage.test --coverage=false`
Expected: FAIL: `put`, `get` and `remove` do not exist on `DocumentStorage`.

- [ ] **Step 3: Implement**

In `services/compliance-node/src/storage.ts`, replace:

```ts
// Document files live in MinIO (S3-compatible); their metadata lives in Postgres.
import { Client } from "minio";
```

with:

```ts
// Document files live in MinIO (S3-compatible); their metadata lives in Postgres.
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { Client } from "minio";
```

In `services/compliance-node/src/storage.ts`, replace:

```ts
  /** Resolves when the store answers and the documents bucket exists. */
  check(): Promise<void>;
}
```

with:

```ts
  /** Resolves when the store answers and the documents bucket exists. */
  check(): Promise<void>;
  put(key: string, content: Buffer, contentType: string): Promise<void>;
  /** The whole object; rejects when there is none under the key. */
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}
```

In `services/compliance-node/src/storage.ts`, replace:

```ts
  { timeoutMs = 3000 }: { timeoutMs?: number } = {},
): DocumentStorage {
```

with:

```ts
  { timeoutMs = 3000, fileTimeoutMs = 15_000 }: { timeoutMs?: number; fileTimeoutMs?: number } = {},
): DocumentStorage {
```

In `services/compliance-node/src/storage.ts`, replace:

```ts
        throw new Error(`bucket "${bucket}" does not exist`);
      }
    },
  };
```

with:

```ts
        throw new Error(`bucket "${bucket}" does not exist`);
      }
    },
    async put(key, content, contentType) {
      await withTimeout(client.putObject(bucket, key, content, content.length, { "Content-Type": contentType }), fileTimeoutMs);
    },
    async get(key) {
      let stream: Readable | undefined;
      const read = async () => {
        stream = await client.getObject(bucket, key);
        return buffer(stream);
      };
      try {
        return await withTimeout(read(), fileTimeoutMs);
      } catch (err) {
        stream?.destroy();
        throw err;
      }
    },
    async remove(key) {
      await withTimeout(client.removeObject(bucket, key), fileTimeoutMs);
    },
  };
```

- [ ] **Step 4: Run the tests and lint**

Run: `npm test -w @brokerflow/compliance-node && npm run lint -w @brokerflow/compliance-node`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add services/compliance-node/src/storage.ts services/compliance-node/src/storage.test.ts
git commit -m "feat(compliance): put, get and remove document files in MinIO" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The service

**Files:**
- Create: `services/compliance-node/src/{transactions,compliance-files,thrift-mapping,documents-handler}.ts`
- Modify: `services/compliance-node/src/{audit,service,main,test-files}.ts`, `services/compliance-node/service.yaml`, `compose.yaml`
- Test: `services/compliance-node/src/{transactions,compliance-files,documents-handler}.test.ts`, `services/compliance-node/src/service.test.ts`

**Interfaces:**
- Consumes: the Node kit's `dependencyError` and `maxBodyBytes` (Task 2), the rules (Task 3), `FileStore` (Task 4), `DocumentStorage` (Task 5).
- Produces (`transactions.ts`): `type RequestContext`; `type ReadTransaction = (rc: RequestContext, transactionId: string) => Promise<TransactionFacts>`; `transactionReader(url: string, timeoutMs = 2000): ReadTransaction`.
- Produces (`compliance-files.ts`): `interface ComplianceFilesDeps { store; storage; readTransaction; logger? }`; `class ComplianceFiles` with `load(transactionId)`, `content(transactionId, documentId)`, `upload(rc, { transactionId, item, fileName, content })`, `generate(rc, transactionId)`, `send(rc, transactionId, documentId)`, `sign(rc, transactionId, signerId)`, `review(rc, transactionId, documentId, verdict)`, `approve(rc, transactionId)`, `list(state, page, pageSize)`.
- Produces (`documents-handler.ts`): `documentHandlers(files: ComplianceFiles, logger?: Logger)`, the nine operations of Task 1.
- Produces (`service.ts`): `createHandler(version, checks, audit, documents)`, where `documents` is what `documentHandlers` answers.

- [ ] **Step 1: Write the fakes**

Append to `services/compliance-node/src/test-files.ts`:

```ts
/** Everything ComplianceFiles works with, in memory. The store runs the real rules. */
export function fakes(over: Partial<ComplianceFilesDeps> = {}) {
  const files = new Map<string, ComplianceFile>();
  const objects = new Map<string, Buffer>();
  const actors: Actor[] = [];
  const load = async (t: string) => files.get(t) ?? emptyFile(t);
  const deps: ComplianceFilesDeps = {
    store: {
      load,
      change: async (t, actor, decide) => {
        const file = await load(t);
        const change = decide(file, AT);
        if (!change) return { file, changed: false };
        const next = applyChange(file, change);
        files.set(t, next);
        actors.push(actor);
        return { file: next, changed: true };
      },
      document: async (t, id) => files.get(t)?.versions.find((v) => v.id === id),
      list: async () => ({ items: [], total: 0 }),
    },
    storage: {
      put: async (key, content) => void objects.set(key, content),
      get: async (key) => {
        const content = objects.get(key);
        if (!content) throw new Error("no such key");
        return content;
      },
      remove: async (key) => void objects.delete(key),
    },
    readTransaction: async () => facts(),
    ...over,
  };
  return { deps, files, objects, actors };
}
```

In `services/compliance-node/src/test-files.ts`, replace:

```ts
import { ITEMS, versionsOf, type ComplianceFile, type ItemKey } from "./domain/checklist.js";
```

with:

```ts
import { ITEMS, versionsOf, type ComplianceFile, type ItemKey } from "./domain/checklist.js";
import type { ComplianceFilesDeps } from "./compliance-files.js";
import type { Actor } from "./file-store.js";
```

- [ ] **Step 2: Write the failing tests**

Create `services/compliance-node/src/transactions.test.ts`:

```ts
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, it } from "@jest/globals";
import { common, transaction, TransactionService } from "@brokerflow/contracts";
import { createServiceApp, ThriftCallError } from "@brokerflow/observability";
import { transactionReader, type RequestContext } from "./transactions.js";

const { PartyRole, TransactionStatus } = transaction;

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections(); // one of them never gets its answer
  server?.close();
  server = undefined;
});

const rc = new common.RequestContext({
  requestId: "r-1",
  userId: "u-agent",
  role: "agent",
  email: "agent@brokerflow.example",
  scope: "own",
  correlationId: "c-1",
});

const sample = (status: number) =>
  new transaction.Transaction({
    id: "t-1",
    propertyAddress: "12 Harbour St",
    office: "Downtown",
    coordinatorId: "u-coordinator",
    acceptedDate: "2027-01-04",
    closingDate: "2027-02-15",
    status,
    parties: [
      new transaction.Party({ role: PartyRole.LISTING_AGENT, name: "Riley Agent", email: "agent@brokerflow.example" }),
      new transaction.Party({ role: PartyRole.SELLER, name: "Sam Seller" }),
      new transaction.Party({ role: PartyRole.BUYER, name: "Alex Buyer", email: "alex@example.com" }),
      new transaction.Party({ role: PartyRole.LENDER, name: "First Bank" }),
    ],
    milestones: [],
    summary: new transaction.TransactionSummary({ total: 0, done: 0, atRisk: 0, overdue: 0 }),
    createdAt: "2027-01-04T10:00:00Z",
  });

/** A transaction-go that answers getTransaction with this. */
async function start(getTransaction: (rc: RequestContext, id: string) => Promise<unknown>): Promise<string> {
  server = createServiceApp({ processor: new TransactionService.Processor({ getTransaction: (c: RequestContext, id: string) => getTransaction(c, id) }) }).listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
}

it("reads what the rules need: only buyers and sellers sign, and emails stay behind", async () => {
  const url = await start(async () => sample(TransactionStatus.ACTIVE));
  expect(await transactionReader(url)(rc, "t-1")).toEqual({
    active: true,
    address: "12 Harbour St",
    closingDate: "2027-02-15",
    parties: [
      { role: "seller", name: "Sam Seller" },
      { role: "buyer", name: "Alex Buyer" },
    ],
  });
});

it.each([
  ["closed", TransactionStatus.CLOSED],
  ["cancelled", TransactionStatus.CANCELLED],
])("a %s transaction is not active", async (_name, status) => {
  const url = await start(async () => sample(status));
  expect((await transactionReader(url)(rc, "t-1")).active).toBe(false);
});

it("asks under the caller's context, so transaction-go applies their scope", async () => {
  let seen: unknown;
  const url = await start(async (context, id) => {
    seen = { ...context, id };
    throw new common.NotFound({ message: `transaction ${id} not found` });
  });
  await expect(transactionReader(url)(rc, "t-1")).rejects.toBeInstanceOf(common.NotFound);
  expect(seen).toMatchObject({ id: "t-1", userId: "u-agent", scope: "own", email: "agent@brokerflow.example", requestId: "r-1", correlationId: "c-1" });
});

it("gives up after its timeout", async () => {
  const url = await start(() => new Promise(() => undefined));
  await expect(transactionReader(url, 50)(rc, "t-1")).rejects.toBeInstanceOf(ThriftCallError);
});
```

Create `services/compliance-node/src/compliance-files.test.ts`:

```ts
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, jest } from "@jest/globals";
import { common } from "@brokerflow/contracts";
import { ThriftCallError, type Logger } from "@brokerflow/observability";
import { ComplianceFiles } from "./compliance-files.js";
import { NotInFile, Refused } from "./domain/changes.js";
import { Invalid } from "./domain/input.js";
import { acceptedFile, emptyFile, facts, fakes, generate, latest, pdfBytes, TRANSACTION, upload as uploaded } from "./test-files.js";
import type { ReadTransaction } from "./transactions.js";

const rc = new common.RequestContext({ requestId: "r-1", userId: "u-coordinator", role: "coordinator", correlationId: "c-1" });
const content = pdfBytes();
const request = (over = {}) => ({ transactionId: TRANSACTION, item: "loan_approval" as const, fileName: "loan.pdf", content, ...over });
const down = async () => {
  throw new Error("connect ECONNREFUSED");
};
const fakeLogger = () => ({ warn: jest.fn(), error: jest.fn() }) as unknown as Logger & { warn: jest.Mock };

describe("uploading", () => {
  it("stores the object, then its row, and says who asked", async () => {
    const { deps, objects, actors } = fakes();
    const file = await new ComplianceFiles(deps).upload(rc, request({ fileName: "C:\\deals\\loan.pdf" }));
    const document = latest(file, "loan_approval");
    expect(document).toMatchObject({
      version: 1,
      fileName: "loan.pdf",
      contentType: "application/pdf",
      sizeBytes: content.length,
      sha256: createHash("sha256").update(content).digest("hex"),
      objectKey: `transactions/${TRANSACTION}/${document.id}`,
      uploadedBy: "u-coordinator",
    });
    expect(objects.get(document.objectKey)).toBe(content);
    expect(actors).toEqual([expect.objectContaining({ id: "u-coordinator", role: "coordinator", requestId: "r-1", correlationId: "c-1" })]);
  });

  it("checks the file before it calls anybody", async () => {
    const readTransaction = jest.fn(async () => facts());
    const { deps, objects } = fakes({ readTransaction });
    await expect(new ComplianceFiles(deps).upload(rc, request({ content: Buffer.from("hello") }))).rejects.toBeInstanceOf(Invalid);
    expect(readTransaction).not.toHaveBeenCalled();
    expect(objects.size).toBe(0);
  });

  it("saves nothing when the transaction can't be read", async () => {
    const logger = fakeLogger();
    const unreachable = fakes({ logger, readTransaction: async () => { throw new ThriftCallError("timeout", "did not answer"); } });
    await expect(new ComplianceFiles(unreachable.deps).upload(rc, request())).rejects.toMatchObject({ dependency: "transaction-go" });
    expect(unreachable.objects.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ dependency: "transaction-go" }), expect.any(String));

    const outside = fakes({ readTransaction: async () => { throw new common.NotFound({ message: "transaction t-1 not found" }); } });
    await expect(new ComplianceFiles(outside.deps).upload(rc, request())).rejects.toBeInstanceOf(common.NotFound);
  });

  it("saves nothing when the object can't be stored", async () => {
    const { deps, files } = fakes();
    deps.storage = { ...deps.storage, put: down };
    await expect(new ComplianceFiles(deps).upload(rc, request())).rejects.toMatchObject({ dependency: "document storage" });
    expect(files.size).toBe(0);
  });

  it("removes the object when the rules refuse the upload or it repeats the latest version", async () => {
    const closed = fakes({ readTransaction: async () => facts({ active: false }) });
    await expect(new ComplianceFiles(closed.deps).upload(rc, request())).rejects.toBeInstanceOf(Refused);
    expect(closed.objects.size).toBe(0);

    const { deps, objects } = fakes();
    const service = new ComplianceFiles(deps);
    await service.upload(rc, request());
    const again = await service.upload(rc, request({ fileName: "renamed.pdf" }));
    expect(again.versions).toHaveLength(1);
    expect(objects.size).toBe(1);
  });

  it("removes the object when saving the row fails", async () => {
    const { deps, objects } = fakes();
    deps.store = { ...deps.store, change: down };
    await expect(new ComplianceFiles(deps).upload(rc, request())).rejects.toThrow("ECONNREFUSED");
    expect(objects.size).toBe(0);
  });

  it("keeps the object when the row was saved after all, or nobody can tell", async () => {
    const committed = fakes();
    const { change } = committed.deps.store;
    committed.deps.store = {
      ...committed.deps.store,
      change: async (...args) => {
        await change(...args);
        throw new Error("connection lost during COMMIT");
      },
    };
    await expect(new ComplianceFiles(committed.deps).upload(rc, request())).rejects.toThrow("COMMIT");
    expect(committed.objects.size).toBe(1);

    const gone = fakes();
    gone.deps.store = { ...gone.deps.store, change: down, document: down };
    await expect(new ComplianceFiles(gone.deps).upload(rc, request())).rejects.toThrow("ECONNREFUSED");
    expect(gone.objects.size).toBe(1);
  });

  it("logs an object it can't remove, and still gives the real answer", async () => {
    const logger = fakeLogger();
    const { deps } = fakes({ logger, readTransaction: async () => facts({ active: false }) });
    deps.storage = { ...deps.storage, remove: down };
    await expect(new ComplianceFiles(deps).upload(rc, request())).rejects.toBeInstanceOf(Refused);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ object: expect.stringContaining(TRANSACTION) }), expect.any(String));
  });
});

describe("opening a document", () => {
  it("answers the bytes with the stored name and type", async () => {
    const { deps } = fakes();
    const service = new ComplianceFiles(deps);
    const { id } = latest(await service.upload(rc, request()), "loan_approval");
    expect(await service.content(TRANSACTION, id)).toEqual({ fileName: "loan.pdf", contentType: "application/pdf", content });
  });

  it("doesn't find another transaction's document, or an id that isn't one", async () => {
    const { deps } = fakes();
    const service = new ComplianceFiles(deps);
    const { id } = latest(await service.upload(rc, request()), "loan_approval");
    await expect(service.content(randomUUID(), id)).rejects.toBeInstanceOf(NotInFile);
    await expect(service.content(TRANSACTION, randomUUID())).rejects.toBeInstanceOf(NotInFile);
    await expect(service.content(TRANSACTION, "../secret")).rejects.toBeInstanceOf(NotInFile);
    await expect(service.load("t-1")).rejects.toBeInstanceOf(NotInFile);
  });

  it("names the storage when it can't be reached", async () => {
    const { deps } = fakes();
    const service = new ComplianceFiles(deps);
    const { id } = latest(await service.upload(rc, request()), "loan_approval");
    deps.storage = { ...deps.storage, get: down };
    await expect(service.content(TRANSACTION, id)).rejects.toMatchObject({ dependency: "document storage" });
  });
});

describe("the other changes", () => {
  it("run the rules with what transaction-go says now", async () => {
    const readTransaction = jest.fn<ReadTransaction>(async () => facts());
    const { deps, files } = fakes({ readTransaction });
    const service = new ComplianceFiles(deps);
    files.set(TRANSACTION, uploaded(generate(emptyFile()), "closing_disclosure"));
    const { id } = latest(await service.load(TRANSACTION), "closing_disclosure");

    const sent = await service.send(rc, TRANSACTION, id);
    for (const signer of latest(sent, "closing_disclosure").signers) await service.sign(rc, TRANSACTION, signer.id);
    const accepted = await service.review(rc, TRANSACTION, id, { decision: "accepted" });
    expect(latest(accepted, "closing_disclosure").review).toMatchObject({ decision: "accepted", reviewerId: "u-coordinator" });
    expect(readTransaction).toHaveBeenCalledTimes(4); // send, two signatures, review
    expect(readTransaction).toHaveBeenCalledWith(rc, TRANSACTION);
  });

  it("generate and approve", async () => {
    const { deps, files } = fakes();
    const service = new ComplianceFiles(deps);
    expect((await service.generate(rc, TRANSACTION)).checklist).toMatchObject({ generatedBy: "u-coordinator" });
    files.set(TRANSACTION, acceptedFile());
    expect((await service.approve(rc, TRANSACTION)).checklist).toMatchObject({ approvedBy: "u-coordinator" });
  });

  it("need no document storage", async () => {
    const { deps, files } = fakes();
    deps.storage = { put: down, get: down, remove: down };
    files.set(TRANSACTION, uploaded(generate(emptyFile()), "loan_approval"));
    const { id } = latest(await deps.store.load(TRANSACTION), "loan_approval");
    await expect(new ComplianceFiles(deps).review(rc, TRANSACTION, id, { decision: "accepted" })).resolves.toBeDefined();
  });

  it("refuse a rejection without a reason before calling anybody, and ids that aren't ids", async () => {
    const readTransaction = jest.fn(async () => facts());
    const service = new ComplianceFiles(fakes({ readTransaction }).deps);
    await expect(service.review(rc, TRANSACTION, randomUUID(), { decision: "rejected" })).rejects.toBeInstanceOf(Invalid);
    await expect(service.generate(rc, "t-1")).rejects.toBeInstanceOf(NotInFile);
    await expect(service.send(rc, TRANSACTION, "nope")).rejects.toBeInstanceOf(NotInFile);
    await expect(service.sign(rc, TRANSACTION, "nope")).rejects.toBeInstanceOf(NotInFile);
    expect(readTransaction).not.toHaveBeenCalled();
  });

  it("treat an id the same in capitals: it is the same lock and the same Activity", async () => {
    const { deps, files } = fakes();
    await new ComplianceFiles(deps).generate(rc, "AAAAAAAA-1111-4111-8111-111111111111");
    expect([...files.keys()]).toEqual(["aaaaaaaa-1111-4111-8111-111111111111"]);
  });
});
```

Create `services/compliance-node/src/documents-handler.test.ts`:

```ts
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { callThrift, createServiceApp, type Logger } from "@brokerflow/observability";
import { ComplianceFiles } from "./compliance-files.js";
import { documentHandlers } from "./documents-handler.js";
import { facts, fakes, pdfBytes, TRANSACTION } from "./test-files.js";

const { ChecklistItemType, FileState, ItemStatus, ReviewDecision, SignerRole } = compliance;
type Client = InstanceType<typeof ComplianceService.Client>;
type ComplianceFile = InstanceType<typeof compliance.ComplianceFile>;

const rc = new common.RequestContext({ requestId: "r-1", userId: "u-coordinator", role: "coordinator" });
const error = jest.fn();
let fake: ReturnType<typeof fakes>;
let server: Server;
let url: string;

beforeEach(async () => {
  error.mockClear();
  fake = fakes();
  const handler = documentHandlers(new ComplianceFiles(fake.deps), { error, warn: jest.fn() } as unknown as Logger);
  server = createServiceApp({ processor: new ComplianceService.Processor(handler) }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
});
afterEach(() => {
  server.close();
});

const call = <T>(run: (c: Client) => Promise<T>) => callThrift(ComplianceService, url, run);
const failure = (run: (c: Client) => Promise<unknown>) => call(run).then(() => undefined, (err: unknown) => err);
const upload = (item: number, content = pdfBytes(`item ${item}`)) =>
  call((c) => c.uploadDocument(rc, new compliance.UploadDocumentRequest({ transactionId: TRANSACTION, item, fileName: "a.pdf", content })));
const review = (documentId: string, decision: number, reason?: string) =>
  new compliance.ReviewDocumentRequest({ transactionId: TRANSACTION, documentId, decision, reason });
const item = (file: ComplianceFile, type: number) => file.items.find((i) => i.type === type)!;

describe("the file over Thrift", () => {
  it("always has the six items; the checklist's fields are absent until it is generated", async () => {
    const file = await call((c) => c.getComplianceFile(rc, TRANSACTION));
    expect(file.transactionId).toBe(TRANSACTION);
    expect(file.items.map((i) => i.type)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(file.items.map((i) => i.status)).toEqual(Array(6).fill(ItemStatus.MISSING));
    expect(item(file, ChecklistItemType.SELLER_DISCLOSURE).signedBy).toEqual([SignerRole.SELLER, SignerRole.BUYER]);
    expect(file.state ?? undefined).toBeUndefined();
    expect(file.generatedBy ?? undefined).toBeUndefined();
  });

  it("goes from upload to approval", async () => {
    let file = await call((c) => c.generateChecklist(rc, TRANSACTION));
    expect(file).toMatchObject({ state: FileState.WAITING, generatedBy: "u-coordinator" });
    for (const { type, signedBy } of file.items) {
      file = await upload(type);
      const { id } = item(file, type).versions[0]!;
      if (signedBy.length > 0) {
        expect(item(file, type).status).toBe(ItemStatus.AWAITING_SIGNATURES);
        file = await call((c) => c.sendForSignature(rc, TRANSACTION, id));
        for (const signer of item(file, type).versions[0]!.signers) file = await call((c) => c.recordSignature(rc, TRANSACTION, signer.id));
        expect(item(file, type).versions[0]!.signers[0]).toMatchObject({ recordedBy: "u-coordinator", signedAt: expect.any(String) });
      }
      expect(item(file, type).status).toBe(ItemStatus.READY_FOR_REVIEW);
      expect(file.state).toBe(FileState.NEEDS_REVIEW);
      file = await call((c) => c.reviewDocument(rc, review(id, ReviewDecision.ACCEPTED)));
      expect(item(file, type).versions[0]!.review).toMatchObject({ decision: ReviewDecision.ACCEPTED, reviewerId: "u-coordinator" });
    }
    expect(file.state).toBe(FileState.READY_TO_APPROVE);
    file = await call((c) => c.approveFile(rc, TRANSACTION));
    expect(file).toMatchObject({ state: FileState.APPROVED, approvedBy: "u-coordinator", approvedAt: expect.any(String) });
  });

  it("answers a document's bytes, and a rejection's reason", async () => {
    await call((c) => c.generateChecklist(rc, TRANSACTION));
    const { id } = item(await upload(ChecklistItemType.LOAN_APPROVAL), ChecklistItemType.LOAN_APPROVAL).versions[0]!;
    const document = await call((c) => c.getDocumentContent(rc, TRANSACTION, id));
    expect(document).toMatchObject({ fileName: "a.pdf", contentType: "application/pdf" });
    expect(document.content.equals(pdfBytes("item 5"))).toBe(true);

    const rejected = await call((c) => c.reviewDocument(rc, review(id, ReviewDecision.REJECTED, "Blurred")));
    expect(item(rejected, ChecklistItemType.LOAN_APPROVAL)).toMatchObject({ status: ItemStatus.REJECTED, versions: [{ review: { reason: "Blurred" } }] });
  });
});

describe("what it answers when it can't", () => {
  it("a broken rule is a Conflict", async () => {
    expect(await failure((c) => c.approveFile(rc, TRANSACTION))).toMatchObject({ name: "Conflict", message: "Generate the checklist first." });
  });

  it("an unknown document or a malformed id is NotFound", async () => {
    for (const id of ["22222222-2222-4222-8222-222222222222", "nope"]) {
      expect(await failure((c) => c.getDocumentContent(rc, TRANSACTION, id))).toBeInstanceOf(common.NotFound);
    }
    expect(await failure((c) => c.getComplianceFile(rc, ""))).toBeInstanceOf(common.NotFound);
  });

  it("bad input is a ValidationError that names the field", async () => {
    const fieldsOf = async (run: (c: Client) => Promise<unknown>) => ((await failure(run)) as InstanceType<typeof common.ValidationError>).fields.map((f) => f.field);
    expect(await failure(() => upload(ChecklistItemType.LOAN_APPROVAL, Buffer.from("hello")))).toMatchObject({ message: "Upload a PDF, PNG or JPEG file." });
    expect(await fieldsOf(() => upload(ChecklistItemType.LOAN_APPROVAL, Buffer.alloc(0)))).toEqual(["content"]);
    expect(await fieldsOf(() => upload(99))).toEqual(["item"]);
    expect(await fieldsOf((c) => c.reviewDocument(rc, review("22222222-2222-4222-8222-222222222222", 9)))).toEqual(["decision"]);
    expect(await fieldsOf((c) => c.reviewDocument(rc, review("22222222-2222-4222-8222-222222222222", ReviewDecision.REJECTED)))).toEqual(["reason"]);
  });

  it("a missing dependency is Unavailable", async () => {
    fake.deps.readTransaction = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    expect(await failure((c) => c.generateChecklist(rc, TRANSACTION))).toMatchObject({ dependency: "transaction-go" });
  });

  it("anything else is logged, and answered without its cause", async () => {
    fake.deps.readTransaction = async () => facts();
    fake.deps.store = { ...fake.deps.store, load: async () => { throw new Error("password authentication failed"); } };
    const err = await failure((c) => c.getComplianceFile(rc, TRANSACTION));
    expect(err).toMatchObject({ message: "internal error" });
    expect(err).not.toBeInstanceOf(common.NotFound);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("the reviewer's list", () => {
  const page = (n: number, pageSize: number) => new common.PageRequest({ page: n, pageSize });

  it("filters, pages and counts the items", async () => {
    const list = jest.fn(fake.deps.store.list);
    list.mockResolvedValue({
      items: [{ transactionId: TRANSACTION, address: "12 Harbour St", closingDate: "2027-02-15", state: "needs_review", readyItems: 2, acceptedItems: 3 }],
      total: 21,
    });
    fake.deps.store = { ...fake.deps.store, list };
    const answer = await call((c) => c.listFiles(rc, new compliance.FileFilter({ state: FileState.NEEDS_REVIEW }), page(2, 20)));
    expect(list).toHaveBeenCalledWith("needs_review", 2, 20);
    expect(answer.page).toMatchObject({ page: 2, pageSize: 20, total: 21 });
    expect(answer.items).toEqual([
      expect.objectContaining({ transactionId: TRANSACTION, closingDate: "2027-02-15", state: FileState.NEEDS_REVIEW, readyItems: 2, acceptedItems: 3, totalItems: 6 }),
    ]);

    await call((c) => c.listFiles(rc, new compliance.FileFilter(), page(1, 20)));
    expect(list).toHaveBeenLastCalledWith(undefined, 1, 20);
  });

  it("refuses an unknown state or page", async () => {
    expect(await failure((c) => c.listFiles(rc, new compliance.FileFilter({ state: 9 as number }), page(1, 20)))).toBeInstanceOf(common.ValidationError);
    expect(await failure((c) => c.listFiles(rc, new compliance.FileFilter(), page(0, 101)))).toMatchObject({
      fields: [{ field: "page.page" }, { field: "page.pageSize" }],
    });
  });
});
```

In `services/compliance-node/src/service.test.ts`, replace:

```ts
import type { AuditEvent } from "./audit.js";
import { createHandler, SERVICE_NAME, type AuditRepository } from "./service.js";
```

with:

```ts
import type { AuditEvent } from "./audit.js";
import { ComplianceFiles } from "./compliance-files.js";
import { documentHandlers } from "./documents-handler.js";
import { createHandler, SERVICE_NAME, type AuditRepository } from "./service.js";
import { fakes, TRANSACTION } from "./test-files.js";
```

In `services/compliance-node/src/service.test.ts`, replace:

```ts
  const app = createServiceApp({ processor: new ComplianceService.Processor(createHandler("test", checks, audit)) });
```

with:

```ts
  const documents = documentHandlers(new ComplianceFiles(fakes().deps));
  const app = createServiceApp({ processor: new ComplianceService.Processor(createHandler("test", checks, audit, documents)) });
```

Append to `services/compliance-node/src/service.test.ts`:

```ts
it("answers the document operations beside the audit trail's", async () => {
  expect((await call((c) => c.getComplianceFile(rc, TRANSACTION))).items).toHaveLength(6);
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `npm test -w @brokerflow/compliance-node -- transactions compliance-files documents-handler service.test --coverage=false`
Expected: FAIL: the new modules do not exist.

- [ ] **Step 4: Read the transaction**

Create `services/compliance-node/src/transactions.ts`:

```ts
// What compliance-node reads from transaction-go just before each change (ADR-010's pattern, ADR-011).
import { common, transaction, TransactionService } from "@brokerflow/contracts";
import { callThrift } from "@brokerflow/observability";
import type { TransactionFacts } from "./domain/changes.js";
import type { SignerRole } from "./domain/checklist.js";

export type RequestContext = InstanceType<typeof common.RequestContext>;
type Client = InstanceType<typeof TransactionService.Client>;

/** Reads a transaction under the caller's scope: outside it, transaction-go answers NotFound. */
export type ReadTransaction = (rc: RequestContext, transactionId: string) => Promise<TransactionFacts>;

/** The parties who sign. Agents and lenders don't. */
const SIGNERS = new Map<number, SignerRole>([
  [transaction.PartyRole.BUYER, "buyer"],
  [transaction.PartyRole.SELLER, "seller"],
]);

export function transactionReader(url: string, timeoutMs = 2000): ReadTransaction {
  return async (rc, transactionId) => {
    const found = await callThrift(TransactionService, url, (c: Client) => c.getTransaction(rc, transactionId), {
      timeoutMs,
      requestId: rc.requestId,
      headers: rc.correlationId ? { "X-Correlation-Id": rc.correlationId } : undefined,
    });
    return {
      active: found.status === transaction.TransactionStatus.ACTIVE,
      address: found.propertyAddress,
      closingDate: found.closingDate,
      parties: found.parties.flatMap(({ role, name }) => {
        const signer = SIGNERS.get(role);
        return signer ? [{ role: signer, name }] : [];
      }),
    };
  };
}
```

- [ ] **Step 5: Write the operations**

In `services/compliance-node/src/audit.ts`, replace:

```ts
const UUID = /^[0-9a-f]{8}
```

with:

```ts
export const UUID = /^[0-9a-f]{8}
```

In `services/compliance-node/src/audit.ts`, replace:

```ts
/** Field errors for a listAuditEvents call. */
export function validateQuery(filter: AuditFilter, page: number, pageSize: number): FieldError[] {
  const errors: FieldError[] = [];
```

with:

```ts
/** Field errors for any list's page. */
export function validatePage(page: number, pageSize: number): FieldError[] {
  const errors: FieldError[] = [];
  if (!Number.isInteger(page) || page < 1) errors.push(fieldError("page.page", "Must be 1 or more"));
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    errors.push(fieldError("page.pageSize", `Must be 1–${MAX_PAGE_SIZE}`));
  }
  return errors;
}

/** Field errors for a listAuditEvents call. */
export function validateQuery(filter: AuditFilter, page: number, pageSize: number): FieldError[] {
  const errors: FieldError[] = [];
```

In `services/compliance-node/src/audit.ts`, replace:

```ts
  if (filter.outcome != null && !OUTCOME_NAMES[filter.outcome]) errors.push(fieldError("filter.outcome", "Unknown outcome"));
  if (!Number.isInteger(page) || page < 1) errors.push(fieldError("page.page", "Must be 1 or more"));
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    errors.push(fieldError("page.pageSize", `Must be 1–${MAX_PAGE_SIZE}`));
  }
  return errors;
}
```

with:

```ts
  if (filter.outcome != null && !OUTCOME_NAMES[filter.outcome]) errors.push(fieldError("filter.outcome", "Unknown outcome"));
  return [...errors, ...validatePage(page, pageSize)];
}
```

Create `services/compliance-node/src/compliance-files.ts`:

```ts
// What compliance-node does with a transaction's file (ADR-011): reads the transaction, stores the bytes, and runs
// the rules in the store. Throws the rules' own errors; documents-handler turns them into the contract's exceptions.
import { createHash, randomUUID } from "node:crypto";
import { currentTraceId, dependencyError, type Logger } from "@brokerflow/observability";
import { UUID } from "./audit.js";
import {
  decideApproval,
  decideGenerate,
  decideReview,
  decideSend,
  decideSignature,
  decideUpload,
  NotInFile,
  Refused,
  type Change,
  type NewDocument,
  type Stamp,
  type TransactionFacts,
} from "./domain/changes.js";
import type { ComplianceFile, FileState, ItemKey } from "./domain/checklist.js";
import { checkUpload, checkVerdict, type Verdict } from "./domain/input.js";
import type { Actor, FileStore } from "./file-store.js";
import type { DocumentStorage } from "./storage.js";
import type { ReadTransaction, RequestContext } from "./transactions.js";

export interface ComplianceFilesDeps {
  store: Pick<FileStore, "load" | "change" | "document" | "list">;
  storage: Pick<DocumentStorage, "put" | "get" | "remove">;
  readTransaction: ReadTransaction;
  logger?: Logger;
}

export interface Upload {
  transactionId: string;
  item: ItemKey;
  fileName: string;
  content: Buffer;
}

const DOCUMENT_STORAGE = "document storage";

/** The id in the form every table and the audit trail use. One that isn't a UUID names nothing. */
function knownId(what: "transaction" | "document" | "signer", id: string): string {
  if (!UUID.test(id)) throw new NotInFile(`${what} ${id} not found`);
  return id.toLowerCase();
}

const actorOf = (rc: RequestContext): Actor => ({
  id: rc.userId,
  role: rc.role,
  requestId: rc.requestId,
  correlationId: rc.correlationId,
  traceId: currentTraceId(),
});

const stampOf = (rc: RequestContext, at: string): Stamp => ({ by: rc.userId, at, newId: randomUUID });

export class ComplianceFiles {
  constructor(private readonly deps: ComplianceFilesDeps) {}

  async load(transactionId: string): Promise<ComplianceFile> {
    return this.deps.store.load(knownId("transaction", transactionId));
  }

  async content(transactionId: string, documentId: string): Promise<{ fileName: string; contentType: string; content: Buffer }> {
    const document = await this.deps.store.document(knownId("transaction", transactionId), knownId("document", documentId));
    if (!document) throw new NotInFile(`document ${documentId} not found`);
    const content = await this.reach(DOCUMENT_STORAGE, () => this.deps.storage.get(document.objectKey));
    return { fileName: document.fileName, contentType: document.contentType, content };
  }

  /**
   * Stores the object before its row, so that no row ever names a missing object. When the row is not added, the
   * object is removed again.
   */
  async upload(rc: RequestContext, upload: Upload): Promise<ComplianceFile> {
    const transactionId = knownId("transaction", upload.transactionId);
    const { content, item } = upload;
    const { fileName, contentType } = checkUpload(upload);
    const facts = await this.transaction(rc, transactionId);

    const id = randomUUID();
    const document: NewDocument = {
      id,
      item,
      fileName,
      contentType,
      sizeBytes: content.length,
      sha256: createHash("sha256").update(content).digest("hex"),
      objectKey: `transactions/${transactionId}/${id}`,
    };
    await this.reach(DOCUMENT_STORAGE, () => this.deps.storage.put(document.objectKey, content, contentType));
    try {
      const { file, changed } = await this.deps.store.change(transactionId, actorOf(rc), (current, at) =>
        decideUpload(current, facts, stampOf(rc, at), document),
      );
      if (!changed) await this.discard(document.objectKey);
      return file;
    } catch (err) {
      if (err instanceof Refused || !(await this.isSaved(transactionId, id))) await this.discard(document.objectKey);
      throw err;
    }
  }

  generate(rc: RequestContext, transactionId: string): Promise<ComplianceFile> {
    return this.change(rc, transactionId, decideGenerate);
  }

  async send(rc: RequestContext, transactionId: string, documentId: string): Promise<ComplianceFile> {
    const id = knownId("document", documentId);
    return this.change(rc, transactionId, (file, facts, stamp) => decideSend(file, facts, stamp, id));
  }

  async sign(rc: RequestContext, transactionId: string, signerId: string): Promise<ComplianceFile> {
    const id = knownId("signer", signerId);
    return this.change(rc, transactionId, (file, facts, stamp) => decideSignature(file, facts, stamp, id));
  }

  async review(rc: RequestContext, transactionId: string, documentId: string, verdict: Verdict): Promise<ComplianceFile> {
    const id = knownId("document", documentId);
    const checked = checkVerdict(verdict);
    return this.change(rc, transactionId, (file, facts, stamp) => decideReview(file, facts, stamp, id, checked));
  }

  approve(rc: RequestContext, transactionId: string): Promise<ComplianceFile> {
    return this.change(rc, transactionId, decideApproval);
  }

  list(state: FileState | undefined, page: number, pageSize: number) {
    return this.deps.store.list(state, page, pageSize);
  }

  private async change(
    rc: RequestContext,
    transactionId: string,
    decide: (file: ComplianceFile, facts: TransactionFacts, stamp: Stamp) => Change | undefined,
  ): Promise<ComplianceFile> {
    const id = knownId("transaction", transactionId);
    const facts = await this.transaction(rc, id);
    const { file } = await this.deps.store.change(id, actorOf(rc), (current, at) => decide(current, facts, stampOf(rc, at)));
    return file;
  }

  private transaction(rc: RequestContext, transactionId: string): Promise<TransactionFacts> {
    return this.reach("transaction-go", () => this.deps.readTransaction(rc, transactionId));
  }

  /** Calls a dependency. When it can't be reached, logs why and throws Unavailable, naming it. */
  private async reach<T>(dependency: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      const answer = dependencyError(dependency, err);
      if (answer !== err) this.deps.logger?.warn({ dependency, cause: String(err) }, "dependency unavailable");
      throw answer;
    }
  }

  /** Whether the row is there after all: a commit can fail to report back and still have happened. */
  private async isSaved(transactionId: string, documentId: string): Promise<boolean> {
    try {
      return (await this.deps.store.document(transactionId, documentId)) !== undefined;
    } catch {
      return true; // Nobody can tell. Keep the object: one that no row names can't be opened.
    }
  }

  private async discard(objectKey: string): Promise<void> {
    await this.deps.storage.remove(objectKey).catch((err: unknown) => {
      this.deps.logger?.warn({ object: objectKey, cause: String(err) }, "could not remove an unused object");
    });
  }
}
```

- [ ] **Step 6: Map to and from Thrift**

Create `services/compliance-node/src/thrift-mapping.ts`:

```ts
// The domain's plain data to and from the Thrift contract. The enums' names are the domain's names in capitals.
import { compliance } from "@brokerflow/contracts";
import {
  ITEMS,
  itemStatus,
  summarize,
  versionsOf,
  type ComplianceFile,
  type DocumentVersion,
} from "./domain/checklist.js";
import type { FileSummary } from "./file-store.js";

type ThriftEnum = Record<string | number, string | number>;

/** "needs_review" -> FileState.NEEDS_REVIEW */
const enumValue = (e: unknown, name: string) => (e as ThriftEnum)[name.toUpperCase()] as number;

/** FileState.NEEDS_REVIEW -> "needs_review"; undefined for a value the enum doesn't have. */
export function enumName<T extends string>(e: unknown, value: number): T | undefined {
  const name = (e as ThriftEnum)[value];
  return typeof name === "string" ? (name.toLowerCase() as T) : undefined;
}

function toThriftDocument(d: DocumentVersion): InstanceType<typeof compliance.Document> {
  return new compliance.Document({
    id: d.id,
    version: d.version,
    fileName: d.fileName,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    uploadedBy: d.uploadedBy,
    uploadedAt: d.uploadedAt,
    sentForSignatureAt: d.sentAt,
    signers: d.signers.map((s) => new compliance.Signer({ ...s, role: enumValue(compliance.SignerRole, s.role) })),
    review: d.review && new compliance.Review({ ...d.review, decision: enumValue(compliance.ReviewDecision, d.review.decision) }),
  });
}

export function toThriftFile(file: ComplianceFile): InstanceType<typeof compliance.ComplianceFile> {
  const { checklist } = file;
  return new compliance.ComplianceFile({
    transactionId: file.transactionId,
    items: ITEMS.map((item) => {
      const versions = versionsOf(file, item.key);
      return new compliance.ChecklistItem({
        type: enumValue(compliance.ChecklistItemType, item.key),
        signedBy: item.signedBy.map((role) => enumValue(compliance.SignerRole, role)),
        status: enumValue(compliance.ItemStatus, itemStatus(item, versions[0])),
        versions: versions.map(toThriftDocument),
      });
    }),
    state: checklist && enumValue(compliance.FileState, summarize(file).state),
    generatedBy: checklist?.generatedBy,
    generatedAt: checklist?.generatedAt,
    approvedBy: checklist?.approvedBy,
    approvedAt: checklist?.approvedAt,
  });
}

export function toThriftSummary(f: FileSummary): InstanceType<typeof compliance.FileSummary> {
  return new compliance.FileSummary({ ...f, state: enumValue(compliance.FileState, f.state), totalItems: ITEMS.length });
}
```

Create `services/compliance-node/src/documents-handler.ts`:

```ts
// The document operations of ComplianceService (ADR-011). Each handler declares exactly the parameters of its IDL
// function: the generated processor counts them.
import { common, compliance } from "@brokerflow/contracts";
import type { Logger } from "@brokerflow/observability";
import { validatePage } from "./audit.js";
import type { ComplianceFiles } from "./compliance-files.js";
import { NotInFile, Refused } from "./domain/changes.js";
import type { ComplianceFile, FileState, ItemKey, ReviewDecision } from "./domain/checklist.js";
import { Invalid, type Problem } from "./domain/input.js";
import { enumName, toThriftFile, toThriftSummary } from "./thrift-mapping.js";
import type { RequestContext } from "./transactions.js";

type UploadDocumentRequest = InstanceType<typeof compliance.UploadDocumentRequest>;
type ReviewDocumentRequest = InstanceType<typeof compliance.ReviewDocumentRequest>;
type FileFilter = InstanceType<typeof compliance.FileFilter>;
type PageRequest = InstanceType<typeof common.PageRequest>;

/** The domain's name for a Thrift enum value, or a problem with the field. */
function known<T extends string>(e: unknown, value: number, problem: Problem): T {
  const name = enumName<T>(e, value);
  if (!name) throw new Invalid([problem]);
  return name;
}

export function documentHandlers(files: ComplianceFiles, logger?: Logger) {
  /** The exceptions the contract declares, for the errors the rules throw. The rest is logged and stays here. */
  const answer = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (err instanceof Refused) throw new common.Conflict({ message: err.message });
      if (err instanceof NotInFile) throw new common.NotFound({ message: err.message });
      if (err instanceof Invalid) {
        throw new common.ValidationError({ message: err.message, fields: err.problems.map((p) => new common.FieldError(p)) });
      }
      if (err instanceof common.NotFound || err instanceof common.Unavailable) throw err; // transaction-go or the storage
      logger?.error({ err: err instanceof Error ? { message: err.message, stack: err.stack } : String(err) }, "document operation failed");
      // Thrift sends only the message.
      throw new Error("internal error", { cause: err });
    }
  };
  const answerFile = (run: () => Promise<ComplianceFile>) => answer(async () => toThriftFile(await run()));

  return {
    getComplianceFile: (_rc: unknown, transactionId: string) => answerFile(() => files.load(transactionId)),

    getDocumentContent: (_rc: unknown, transactionId: string, documentId: string) =>
      answer(async () => new compliance.DocumentContent(await files.content(transactionId, documentId))),

    uploadDocument: (rc: RequestContext, req: UploadDocumentRequest) =>
      answerFile(async () => {
        const { transactionId, fileName, content } = req;
        const item = known<ItemKey>(compliance.ChecklistItemType, req.item, { field: "item", message: "Choose an item on the checklist." });
        return files.upload(rc, { transactionId, item, fileName, content });
      }),

    generateChecklist: (rc: RequestContext, transactionId: string) => answerFile(() => files.generate(rc, transactionId)),

    sendForSignature: (rc: RequestContext, transactionId: string, documentId: string) => answerFile(() => files.send(rc, transactionId, documentId)),

    recordSignature: (rc: RequestContext, transactionId: string, signerId: string) => answerFile(() => files.sign(rc, transactionId, signerId)),

    reviewDocument: (rc: RequestContext, req: ReviewDocumentRequest) =>
      answerFile(async () => {
        const decision = known<ReviewDecision>(compliance.ReviewDecision, req.decision, { field: "decision", message: "Accept or reject." });
        return files.review(rc, req.transactionId, req.documentId, { decision, reason: req.reason ?? undefined });
      }),

    approveFile: (rc: RequestContext, transactionId: string) => answerFile(() => files.approve(rc, transactionId)),

    listFiles: (_rc: unknown, filter: FileFilter | null, request: PageRequest | null) =>
      answer(async () => {
        const page = request?.page ?? 1;
        const pageSize = request?.pageSize ?? 20;
        const problems = validatePage(page, pageSize);
        if (problems.length > 0) throw new Invalid(problems);
        const wanted = filter?.state;
        const state = wanted == null ? undefined : known<FileState>(compliance.FileState, wanted, { field: "filter.state", message: "Unknown state" });
        const { items, total } = await files.list(state, page, pageSize);
        return new compliance.FilePage({ items: items.map(toThriftSummary), page: new common.PageInfo({ page, pageSize, total }) });
      }),
  };
}
```

- [ ] **Step 7: Wire it up**

In `services/compliance-node/src/service.ts`, replace:

```ts
import { toValidationError, validateEvents, validateQuery, type AuditEvent, type AuditFilter } from "./audit.js";
```

with:

```ts
import { toValidationError, validateEvents, validateQuery, type AuditEvent, type AuditFilter } from "./audit.js";
import type { documentHandlers } from "./documents-handler.js";
```

In `services/compliance-node/src/service.ts`, replace:

```ts
export function createHandler(version: string, checks: ReadyChecks | undefined, audit: AuditRepository) {
  return {
    health: () => healthStatus(SERVICE_NAME, version, checks),
```

with:

```ts
export function createHandler(
  version: string,
  checks: ReadyChecks | undefined,
  audit: AuditRepository,
  documents: ReturnType<typeof documentHandlers>,
) {
  return {
    ...documents,

    health: () => healthStatus(SERVICE_NAME, version, checks),
```

In `services/compliance-node/src/main.ts`, replace:

```ts
import { AuditStore } from "./audit-store.js";
import { createHandler, SERVICE_NAME } from "./service.js";
import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";
```

with:

```ts
import { AuditStore } from "./audit-store.js";
import { ComplianceFiles } from "./compliance-files.js";
import { documentHandlers } from "./documents-handler.js";
import { FileStore } from "./file-store.js";
import { createHandler, SERVICE_NAME } from "./service.js";
import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";
import { transactionReader } from "./transactions.js";

/** A 10 MB document and the request around it. */
const MAX_REQUEST_BYTES = 11 * 1024 * 1024;
```

In `services/compliance-node/src/main.ts`, replace:

```ts
const app = createServiceApp({
  processor: new ComplianceService.Processor(createHandler(version, checks, new AuditStore(pool))),
  ready: allReady(checks),
  logger,
});
```

with:

```ts
const files = new ComplianceFiles({
  store: new FileStore(pool),
  storage,
  readTransaction: transactionReader(envString("TRANSACTION_GO_URL", "http://transaction-go:9101/thrift")),
  logger,
});
const app = createServiceApp({
  processor: new ComplianceService.Processor(createHandler(version, checks, new AuditStore(pool), documentHandlers(files, logger))),
  ready: allReady(checks),
  logger,
  maxBodyBytes: MAX_REQUEST_BYTES,
});
```

In `compose.yaml`, replace:

```yaml
      DOCUMENTS_BUCKET: brokerflow-documents
    depends_on:
```

with:

```yaml
      DOCUMENTS_BUCKET: brokerflow-documents
      TRANSACTION_GO_URL: http://transaction-go:9101/thrift
    depends_on:
```

In `services/compliance-node/service.yaml`, replace:

```yaml
    - DOCUMENTS_BUCKET
    - APP_ENV
```

with:

```yaml
    - DOCUMENTS_BUCKET
    - TRANSACTION_GO_URL
    - APP_ENV
```

An upload holds several copies of the file in memory while it is decoded, hashed and stored, so the service needs more room than before.

In `services/compliance-node/service.yaml`, replace:

```yaml
    memory: 256Mi
```

with:

```yaml
    memory: 512Mi
```

- [ ] **Step 8: Run the tests, lint, and the descriptor check**

Run: `npm test -w @brokerflow/compliance-node && npm run lint -w @brokerflow/compliance-node && npm run validate:descriptors`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add services/compliance-node/src services/compliance-node/service.yaml compose.yaml
git commit -m "feat(compliance): upload, sign, review and approve a transaction's documents" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Permissions and API contracts

**Files:**
- Create: `contracts/api/src/documents.ts`
- Modify: `platform/security/src/permissions.json`, `contracts/api/src/{auth,audit,index}.ts`
- Test: `contracts/api/src/documents.test.ts`, `platform/security/src/permissions.test.ts`, `platform/gateway/src/permissions.test.ts`

**Interfaces:**
- Produces: permissions `document:upload`, `checklist:manage`, `compliance:review`.
- Produces (`@brokerflow/api-contracts`): enums `ChecklistItemType`, `ItemStatus`, `FileState`, `SignerRole`, `ReviewDecision`; `CHECKLIST_ITEM_TITLES: Record<ChecklistItemType, string>`; `MAX_DOCUMENT_BYTES`, `DOCUMENT_TYPES`, `FILE_TOO_LARGE`, `WRONG_FILE_TYPE`; request schemas `UploadDocumentQuery`, `ReviewDocumentRequest`, `ComplianceFilesQuery`; response schemas (people are user ids, as everywhere in the API) `DocumentSigner`, `DocumentReview`, `DocumentVersion`, `ChecklistItem`, `ComplianceFile`, `ComplianceFileSummary`, `ComplianceFilePage`. Each schema also exports its type under the same name.

- [ ] **Step 1: Write the failing tests**

Create `contracts/api/src/documents.test.ts`:

```ts
import { describe, expect, test } from "@jest/globals";
import { AUDIT_ACTIONS } from "./audit.js";
import { CHECKLIST_ITEM_TITLES, ChecklistItemType, ComplianceFile, ComplianceFilesQuery, ReviewDocumentRequest, UploadDocumentQuery } from "./documents.js";

describe("requests", () => {
  test("an upload names one of the six items", () => {
    expect(UploadDocumentQuery.parse({ item: "loan_approval" })).toEqual({ item: "loan_approval" });
    expect(UploadDocumentQuery.safeParse({ item: "selfie" }).error?.issues[0]).toMatchObject({ path: ["item"], message: "Choose an item on the checklist." });
    expect(UploadDocumentQuery.safeParse({}).success).toBe(false);
  });

  test("only a rejection needs a reason", () => {
    expect(ReviewDocumentRequest.parse({ decision: "accepted" })).toEqual({ decision: "accepted" });
    expect(ReviewDocumentRequest.parse({ decision: "rejected", reason: " Blurred " })).toEqual({ decision: "rejected", reason: "Blurred" });
    for (const reason of [undefined, "  "]) {
      expect(ReviewDocumentRequest.safeParse({ decision: "rejected", reason }).error?.issues[0]).toMatchObject({ path: ["reason"], message: "Give a reason." });
    }
    expect(ReviewDocumentRequest.safeParse({ decision: "rejected", reason: "x".repeat(501) }).success).toBe(false);
    expect(ReviewDocumentRequest.safeParse({ decision: "maybe" }).error?.issues[0]).toMatchObject({ path: ["decision"], message: "Accept or reject." });
  });

  test("the reviewer's list defaults to its first page, in any state", () => {
    expect(ComplianceFilesQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(ComplianceFilesQuery.parse({ state: "needs_review", page: "2" })).toEqual({ state: "needs_review", page: 2, pageSize: 20 });
    expect(ComplianceFilesQuery.safeParse({ state: "lost" }).success).toBe(false);
  });
});

test("every item has a title", () => {
  expect(ChecklistItemType.options.map((item) => CHECKLIST_ITEM_TITLES[item])).toEqual([
    "Purchase agreement",
    "Seller's disclosure",
    "Inspection report",
    "Appraisal report",
    "Loan approval",
    "Closing disclosure",
  ]);
});

test("a file without a checklist has no state", () => {
  const items = ChecklistItemType.options.map((type) => ({ type, signedBy: [], status: "missing", versions: [] }));
  expect(ComplianceFile.parse({ transactionId: "t-1", items })).toEqual({ transactionId: "t-1", items });
});

test("the Audit log can filter by every new action, and by the permissions a refusal names", () => {
  expect(AUDIT_ACTIONS).toEqual(
    expect.arrayContaining([
      "document.upload",
      "checklist.generate",
      "signature.request",
      "signature.record",
      "document.accept",
      "document.reject",
      "checklist.approve",
      "checklist.manage",
      "compliance.review",
    ]),
  );
});
```

In `platform/security/src/permissions.test.ts`, replace:

```ts
      "listing:read": "own",
      "listing:write": "own",
    });
    expect(permissionsFor("compliance")).toEqual({ "transaction:read": "all", "audit:read": "all" });
```

with:

```ts
      "listing:read": "own",
      "listing:write": "own",
      "document:upload": "own",
    });
    expect(permissionsFor("compliance")).toEqual({ "transaction:read": "all", "audit:read": "all", "compliance:review": "all" });
```

Append to `platform/security/src/permissions.test.ts`:

```ts
describe("documents", () => {
  const holders = (permission: "document:upload" | "checklist:manage" | "compliance:review") => ROLES.filter((role) => scopeFor(role, permission));

  test("coordinators upload anywhere, agents on their own transactions", () => {
    expect(holders("document:upload")).toEqual(["coordinator", "agent"]);
    expect(scopeFor("coordinator", "document:upload")).toBe("all");
    expect(scopeFor("agent", "document:upload")).toBe("own");
  });

  test("the reviewer neither uploads nor manages the checklist, and nobody else reviews", () => {
    expect(holders("checklist:manage")).toEqual(["coordinator"]);
    expect(holders("compliance:review")).toEqual(["compliance"]);
  });
});
```

In `platform/gateway/src/permissions.test.ts`, replace:

```ts
      "listing:read": "own",
      "listing:write": "own",
    });
```

with:

```ts
      "listing:read": "own",
      "listing:write": "own",
      "document:upload": "own",
    });
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm test -w @brokerflow/api-contracts -- --coverage=false; npm test -w @brokerflow/security -- permissions --coverage=false`
Expected: FAIL: `./documents.js` does not exist, and the matrix lacks the three permissions.

- [ ] **Step 3: Grant the permissions**

In `platform/security/src/permissions.json`, replace:

```json
  "listing:write": {
    "office_manager": "all",
    "managing_broker": "all",
    "agent": "own"
  }
}
```

with:

```json
  "listing:write": {
    "office_manager": "all",
    "managing_broker": "all",
    "agent": "own"
  },
  "document:upload": {
    "coordinator": "all",
    "agent": "own"
  },
  "checklist:manage": {
    "coordinator": "all"
  },
  "compliance:review": {
    "compliance": "all"
  }
}
```

In `contracts/api/src/auth.ts`, replace:

```ts
  "listing:read",
  "listing:write",
] as const;
```

with:

```ts
  "listing:read",
  "listing:write",
  "document:upload",
  "checklist:manage",
  "compliance:review",
] as const;
```

- [ ] **Step 4: Write the schemas**

Create `contracts/api/src/documents.ts`:

```ts
import { z } from "zod";
import { text } from "./input.js";
import { PageInfo } from "./transactions.js";

// A transaction's documents, checklist, signatures and reviews, as the gateway serves them from compliance-node
// (ADR-011, demo steps 10-13). Enum names are the lowercase Thrift enum names (contracts/thrift/compliance.thrift).
// uploadedBy, recordedBy, reviewerId, generatedBy and approvedBy are user ids.

/** In checklist order. */
export const ChecklistItemType = z.enum([
  "purchase_agreement",
  "seller_disclosure",
  "inspection_report",
  "appraisal_report",
  "loan_approval",
  "closing_disclosure",
]);
export type ChecklistItemType = z.infer<typeof ChecklistItemType>;

export const CHECKLIST_ITEM_TITLES: Record<ChecklistItemType, string> = {
  purchase_agreement: "Purchase agreement",
  seller_disclosure: "Seller's disclosure",
  inspection_report: "Inspection report",
  appraisal_report: "Appraisal report",
  loan_approval: "Loan approval",
  closing_disclosure: "Closing disclosure",
};

export const ItemStatus = z.enum(["missing", "awaiting_signatures", "ready_for_review", "accepted", "rejected"]);
export type ItemStatus = z.infer<typeof ItemStatus>;
export const FileState = z.enum(["needs_review", "waiting", "ready_to_approve", "approved"]);
export type FileState = z.infer<typeof FileState>;
export const SignerRole = z.enum(["buyer", "seller"]);
export type SignerRole = z.infer<typeof SignerRole>;
export const ReviewDecision = z.enum(["accepted", "rejected"]);
export type ReviewDecision = z.infer<typeof ReviewDecision>;

/** The same limits at every step: the page, the web server, the gateway and compliance-node. */
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_TYPES: readonly string[] = ["application/pdf", "image/png", "image/jpeg"];
export const FILE_TOO_LARGE = "The file is larger than 10 MB.";
export const WRONG_FILE_TYPE = "Upload a PDF, PNG or JPEG file.";

// ---- requests ----

/** POST /transactions/:id/documents query string. The body is the file and the X-File-Name header its name. */
export const UploadDocumentQuery = z.object({ item: z.enum(ChecklistItemType.options, { error: "Choose an item on the checklist." }) });
export type UploadDocumentQuery = z.infer<typeof UploadDocumentQuery>;

export const ReviewDocumentRequest = z.discriminatedUnion(
  "decision",
  [z.object({ decision: z.literal("accepted") }), z.object({ decision: z.literal("rejected"), reason: text("Give a reason.", 500) })],
  { error: "Accept or reject." },
);
export type ReviewDocumentRequest = z.infer<typeof ReviewDocumentRequest>;

/** GET /compliance/files query string. */
export const ComplianceFilesQuery = z.object({
  state: FileState.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ComplianceFilesQuery = z.infer<typeof ComplianceFilesQuery>;

// ---- responses ----

export const DocumentSigner = z.object({
  id: z.string(),
  role: SignerRole,
  name: z.string(),
  signedAt: z.string().optional(),
  recordedBy: z.string().optional(),
});
export type DocumentSigner = z.infer<typeof DocumentSigner>;

export const DocumentReview = z.object({
  decision: ReviewDecision,
  reason: z.string().optional(),
  reviewerId: z.string(),
  decidedAt: z.string(),
});
export type DocumentReview = z.infer<typeof DocumentReview>;

/** One uploaded version. */
export const DocumentVersion = z.object({
  id: z.string(),
  version: z.number().int(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
  uploadedBy: z.string(),
  uploadedAt: z.string(),
  sentForSignatureAt: z.string().optional(),
  /** Empty until it is sent for signature. */
  signers: z.array(DocumentSigner),
  /** The latest decision. */
  review: DocumentReview.optional(),
});
export type DocumentVersion = z.infer<typeof DocumentVersion>;

export const ChecklistItem = z.object({
  type: ChecklistItemType,
  /** Who must sign; empty when nobody does. */
  signedBy: z.array(SignerRole),
  status: ItemStatus,
  /** Newest first. */
  versions: z.array(DocumentVersion),
});
export type ChecklistItem = z.infer<typeof ChecklistItem>;

/** Every document route answers with the whole file. The fields after items are absent until the checklist is generated. */
export const ComplianceFile = z.object({
  transactionId: z.string(),
  items: z.array(ChecklistItem),
  state: FileState.optional(),
  generatedBy: z.string().optional(),
  generatedAt: z.string().optional(),
  approvedBy: z.string().optional(),
  approvedAt: z.string().optional(),
});
export type ComplianceFile = z.infer<typeof ComplianceFile>;

/** A row of the reviewer's list. */
export const ComplianceFileSummary = z.object({
  transactionId: z.string(),
  address: z.string(),
  closingDate: z.string(),
  state: FileState,
  readyItems: z.number().int(),
  acceptedItems: z.number().int(),
  totalItems: z.number().int(),
});
export type ComplianceFileSummary = z.infer<typeof ComplianceFileSummary>;

export const ComplianceFilePage = z.object({ items: z.array(ComplianceFileSummary), page: PageInfo });
export type ComplianceFilePage = z.infer<typeof ComplianceFilePage>;
```

Append to `contracts/api/src/index.ts`:

```ts
export * from "./documents.js";
```

In `contracts/api/src/audit.ts`, replace:

```ts
  "offer.reject",
  "auth.login",
```

with:

```ts
  "offer.reject",
  "document.upload",
  "checklist.generate",
  "signature.request",
  "signature.record",
  "document.accept",
  "document.reject",
  "checklist.approve",
  "auth.login",
```

In `contracts/api/src/audit.ts`, replace:

```ts
  "listing.write",
  "audit.read",
```

with:

```ts
  "listing.write",
  "checklist.manage",
  "compliance.review",
  "audit.read",
```

- [ ] **Step 5: Run the tests and lint**

The gateway reads the built packages, so build them first.

Run: `npx turbo run build --filter=@brokerflow/api-contracts --filter=@brokerflow/security && npm test -w @brokerflow/api-contracts && npm test -w @brokerflow/security && npm test -w @brokerflow/gateway -- permissions --coverage=false && npm run lint -w @brokerflow/api-contracts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add contracts/api/src platform/security/src/permissions.json platform/security/src/permissions.test.ts platform/gateway/src/permissions.test.ts
git commit -m "feat(contracts): the REST schemas and permissions for documents and reviews" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: The gateway's routes

**Files:**
- Create: `platform/gateway/src/mappers/documents.ts`, `platform/gateway/src/routes/documents.ts`
- Modify: `platform/gateway/src/{config,clients,app,test-helpers}.ts`, `platform/gateway/service.yaml`
- Test: `platform/gateway/src/{documents,clients}.test.ts`, `platform/gateway/src/permissions.test.ts`

**Interfaces:**
- Consumes: the nine operations of Task 1, `readBody` and `BodyTooLargeError` (Task 2), the schemas of Task 7.
- Produces: the nine REST routes of the spec, §9. `GatewayConfig.fileTimeoutMs` from `SERVICE_FILE_TIMEOUT_MS` (25000). `sampleComplianceFile(over)` and `PDF` in `test-helpers.ts`.

- [ ] **Step 1: Extend the test helpers**

In `platform/gateway/src/test-helpers.ts`, replace:

```ts
export function sampleAgent(over: Record<string, unknown> = {}): InstanceType<typeof backoffice.Agent> {
```

with:

```ts
/** Bytes that start like a PDF. */
export const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");

/** A generated checklist: the purchase agreement is sent and half signed, the loan approval rejected, the rest missing. */
export function sampleComplianceFile(over: Record<string, unknown> = {}): InstanceType<typeof compliance.ComplianceFile> {
  const { ChecklistItemType: Item, ItemStatus, SignerRole } = compliance;
  const document = (id: string, more: Record<string, unknown>) =>
    new compliance.Document({
      id,
      version: 1,
      fileName: `${id}.pdf`,
      contentType: "application/pdf",
      sizeBytes: PDF.length,
      sha256: "abc",
      uploadedBy: "u-agent",
      uploadedAt: "2027-01-06T09:00:00.000Z",
      signers: [],
      ...more,
    } as never);
  const items = [Item.PURCHASE_AGREEMENT, Item.SELLER_DISCLOSURE, Item.INSPECTION_REPORT, Item.APPRAISAL_REPORT, Item.LOAN_APPROVAL, Item.CLOSING_DISCLOSURE].map(
    (type) => new compliance.ChecklistItem({ type, signedBy: [], status: ItemStatus.MISSING, versions: [] }),
  );
  items[0] = new compliance.ChecklistItem({
    type: Item.PURCHASE_AGREEMENT,
    signedBy: [SignerRole.BUYER, SignerRole.SELLER],
    status: ItemStatus.AWAITING_SIGNATURES,
    versions: [
      document("d-1", {
        sentForSignatureAt: "2027-01-06T10:00:00.000Z",
        signers: [
          new compliance.Signer({ id: "s-1", role: SignerRole.BUYER, name: "Alex Buyer", signedAt: "2027-01-07T10:00:00.000Z", recordedBy: "u-coordinator" }),
          new compliance.Signer({ id: "s-2", role: SignerRole.SELLER, name: "Sam Seller" }),
        ],
      }),
    ],
  });
  items[4] = new compliance.ChecklistItem({
    type: Item.LOAN_APPROVAL,
    signedBy: [],
    status: ItemStatus.REJECTED,
    versions: [
      document("d-2", {
        review: new compliance.Review({
          decision: compliance.ReviewDecision.REJECTED,
          reason: "Blurred",
          reviewerId: "u-compliance",
          decidedAt: "2027-01-07T11:00:00.000Z",
        }),
      }),
    ],
  });
  return new compliance.ComplianceFile({
    transactionId: "t-1",
    items,
    state: compliance.FileState.WAITING,
    generatedBy: "u-coordinator",
    generatedAt: "2027-01-06T08:00:00.000Z",
    ...over,
  });
}

export function sampleAgent(over: Record<string, unknown> = {}): InstanceType<typeof backoffice.Agent> {
```

In `platform/gateway/src/test-helpers.ts`, replace:

```ts
        async () => new compliance.AuditPage({ items: [sampleAuditEvent()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
    },
```

with:

```ts
        async () => new compliance.AuditPage({ items: [sampleAuditEvent()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
      ),
      getComplianceFile: jest.fn(async () => sampleComplianceFile()),
      getDocumentContent: jest.fn(
        async () => new compliance.DocumentContent({ fileName: "Überweisung 🏠.pdf", contentType: "application/pdf", content: PDF }),
      ),
      uploadDocument: jest.fn(async () => sampleComplianceFile()),
      generateChecklist: jest.fn(async () => sampleComplianceFile()),
      sendForSignature: jest.fn(async () => sampleComplianceFile()),
      recordSignature: jest.fn(async () => sampleComplianceFile()),
      reviewDocument: jest.fn(async () => sampleComplianceFile()),
      approveFile: jest.fn(async () => sampleComplianceFile()),
      listFiles: jest.fn(
        async () =>
          new compliance.FilePage({
            items: [
              new compliance.FileSummary({
                transactionId: "t-1",
                address: "12 Harbour St",
                closingDate: "2027-02-15",
                state: compliance.FileState.NEEDS_REVIEW,
                readyItems: 2,
                acceptedItems: 3,
                totalItems: 6,
              }),
            ],
            page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }),
          }),
      ),
    },
```

- [ ] **Step 2: Write the failing tests**

Create `platform/gateway/src/documents.test.ts`:

```ts
import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, test } from "@jest/globals";
import request from "supertest";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { common, compliance } from "@brokerflow/contracts";
import { authFor, makeApp, PDF } from "./test-helpers.js";

const FILE = "/api/v3/transactions/t-1/documents";
const uploadHeaders = async () => ({
  ...(await authFor("coordinator")),
  // As browsers and the web server send it. Otherwise Node closes the connection with the answer, and a client
  // that is still sending sees a reset instead of the 413.
  Connection: "keep-alive",
  "Content-Type": "application/pdf",
  "X-File-Name": encodeURIComponent("Überweisung 🏠.pdf"),
});
const upload = async (app: ReturnType<typeof makeApp>["app"], body: Buffer | string = PDF, { item = "loan_approval", headers = {} } = {}) =>
  request(app)
    .post(`${FILE}?item=${item}`)
    .set({ ...(await uploadHeaders()), ...headers })
    .send(body);

describe("reading", () => {
  test("GET …/documents answers the file, without empty fields", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get(FILE).set(await authFor("agent"));
    expect(res.status).toBe(200);
    expect(clients.compliance.getComplianceFile.mock.calls[0]).toEqual([expect.objectContaining({ userId: "u-agent", scope: "own" }), "t-1"]);
    expect(res.body).toMatchObject({
      transactionId: "t-1",
      state: "waiting",
      generatedBy: "u-coordinator",
      generatedAt: "2027-01-06T08:00:00.000Z",
    });
    expect(res.body).not.toHaveProperty("approvedBy");
    expect(res.body.items).toHaveLength(6);
    expect(res.body.items[0]).toEqual({
      type: "purchase_agreement",
      signedBy: ["buyer", "seller"],
      status: "awaiting_signatures",
      versions: [
        {
          id: "d-1",
          version: 1,
          fileName: "d-1.pdf",
          contentType: "application/pdf",
          sizeBytes: PDF.length,
          sha256: "abc",
          uploadedBy: "u-agent",
          uploadedAt: "2027-01-06T09:00:00.000Z",
          sentForSignatureAt: "2027-01-06T10:00:00.000Z",
          signers: [
            { id: "s-1", role: "buyer", name: "Alex Buyer", signedAt: "2027-01-07T10:00:00.000Z", recordedBy: "u-coordinator" },
            { id: "s-2", role: "seller", name: "Sam Seller" },
          ],
        },
      ],
    });
    expect(res.body.items[4].versions[0].review).toEqual({
      decision: "rejected",
      reason: "Blurred",
      reviewerId: "u-compliance",
      decidedAt: "2027-01-07T11:00:00.000Z",
    });
  });

  test("a file before its checklist has no state", async () => {
    const { app, clients } = makeApp();
    clients.compliance.getComplianceFile.mockResolvedValueOnce(new compliance.ComplianceFile({ transactionId: "t-1", items: [] }));
    const res = await request(app).get(FILE).set(await authFor("agent"));
    expect(res.body).toEqual({ transactionId: "t-1", items: [] });
  });

  test("outside the caller's scope, the file and its documents are not found", async () => {
    const { app, clients } = makeApp();
    for (const path of [FILE, `${FILE}/d-1/content`]) {
      clients.transaction.getTransaction.mockRejectedValueOnce(new common.NotFound({ message: "transaction t-1 not found" }));
      expect((await request(app).get(path).set(await authFor("agent"))).status).toBe(404);
    }
    expect(clients.compliance.getComplianceFile).not.toHaveBeenCalled();
    expect(clients.compliance.getDocumentContent).not.toHaveBeenCalled();
  });

  test("GET …/content answers the bytes, to open in the browser and never to sniff or cache", async () => {
    const { app, clients } = makeApp();
    const res = await request(app).get(`${FILE}/d-1/content`).set(await authFor("admin")).responseType("blob");
    expect(res.status).toBe(200);
    expect(clients.compliance.getDocumentContent.mock.calls[0]!.slice(1)).toEqual(["t-1", "d-1"]);
    expect((res.body as Buffer).equals(PDF)).toBe(true);
    expect(res.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-length": String(PDF.length),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
    expect(res.headers["content-disposition"]).toMatch(/^inline; /);
    expect(res.headers["content-disposition"]).toContain("filename*=UTF-8''%C3%9Cberweisung%20%F0%9F%8F%A0.pdf");
  });
});

describe("uploading", () => {
  test("sends the bytes, the item and the decoded name", async () => {
    const { app, clients, audits } = makeApp();
    const res = await upload(app);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(6);
    const [rc, req] = clients.compliance.uploadDocument.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "u-coordinator", scope: "all" });
    expect(req).toMatchObject({ transactionId: "t-1", item: compliance.ChecklistItemType.LOAN_APPROVAL, fileName: "Überweisung 🏠.pdf" });
    expect(req.content.equals(PDF)).toBe(true);
    expect(audits()).toEqual([]); // compliance-node records what it did
  });

  test.each(["text/plain", "application/json", "multipart/form-data; boundary=x"])("refuses the type %s", async (type) => {
    const { app, clients } = makeApp();
    const res = await upload(app, "{}", { headers: { "Content-Type": type } });
    expect(res.status).toBe(415);
    expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
  });

  test("refuses more than 10 MB, whether the length is declared or not", async () => {
    const { app, clients } = makeApp();
    const tooLarge = Buffer.alloc(MAX_DOCUMENT_BYTES + 1);
    const declared = await upload(app, tooLarge);
    expect(declared.status).toBe(413);
    expect(declared.body.error).toEqual({ code: "file_too_large", message: FILE_TOO_LARGE });

    const chunked = request(app).post(`${FILE}?item=loan_approval`).set(await uploadHeaders());
    for (let sent = 0; sent < tooLarge.length; sent += 1024 * 1024) chunked.write(tooLarge.subarray(sent, sent + 1024 * 1024));
    expect((await chunked).status).toBe(413);
    expect(clients.compliance.uploadDocument).not.toHaveBeenCalled();
  });

  test("an unknown item or a name that can't be decoded is a 400 that names the field", async () => {
    const { app, audits } = makeApp();
    const item = await upload(app, PDF, { item: "selfie" });
    expect(item.body.error.fields).toEqual([{ field: "item", message: "Choose an item on the checklist." }]);
    const name = await upload(app, PDF, { headers: { "X-File-Name": "%E0%A4%A" } });
    expect(name.status).toBe(400);
    expect(name.body.error.fields).toEqual([{ field: "fileName", message: "Use a file name of 1 to 200 characters." }]);
    expect(audits()).toEqual([
      expect.objectContaining({ action: "document.upload", outcome: "failure", resourceId: "t-1", details: { status: "400" } }),
      expect.objectContaining({ action: "document.upload", outcome: "failure", details: { item: "Loan approval", status: "400" } }),
    ]);
  });

  test("the permission is checked before the body arrives", async () => {
    const server = createServer(makeApp().app).listen(0, "127.0.0.1");
    await once(server, "listening");
    const req = httpRequest({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      method: "POST",
      path: `${FILE}?item=loan_approval`,
      headers: { ...(await authFor("finance")), "Content-Type": "application/pdf", "Content-Length": 1000 },
    });
    req.flushHeaders(); // and never a body
    const [res] = (await once(req, "response")) as [IncomingMessage];
    expect(res.statusCode).toBe(403);
    req.destroy();
    server.close();
  });
});

describe("the other changes", () => {
  const cases = [
    { path: "checklist", operation: "generateChecklist", args: ["t-1"], action: "checklist.generate", details: {}, role: "coordinator" },
    { path: "documents/d-1/signatures", operation: "sendForSignature", args: ["t-1", "d-1"], action: "signature.request", details: { documentId: "d-1" }, role: "coordinator" },
    { path: "signers/s-2/sign", operation: "recordSignature", args: ["t-1", "s-2"], action: "signature.record", details: { signerId: "s-2" }, role: "coordinator" },
    { path: "checklist/approve", operation: "approveFile", args: ["t-1"], action: "checklist.approve", details: {}, role: "compliance" },
  ] as const;

  test.each(cases)("POST …/$path calls $operation, and records a failure", async ({ path, operation, args, action, details, role }) => {
    const { app, clients, audits } = makeApp();
    const post = async () => request(app).post(`/api/v3/transactions/t-1/${path}`).set(await authFor(role)).send({});
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(6);
    expect(clients.compliance[operation].mock.calls[0]!.slice(1)).toEqual(args);
    expect(audits()).toEqual([]);

    clients.compliance[operation].mockRejectedValueOnce(new common.Conflict({ message: "This file is approved, so its documents can't change." }));
    const refused = await post();
    expect(refused.status).toBe(409);
    expect(refused.body.error).toEqual({ code: "conflict", message: "This file is approved, so its documents can't change." });
    expect(audits()).toEqual([expect.objectContaining({ action, outcome: "failure", resourceType: "transaction", resourceId: "t-1", details: { ...details, status: "409" } })]);
  });

  test("POST …/review sends the decision; a rejection needs its reason", async () => {
    const { app, clients, audits } = makeApp();
    const review = async (body: object) => request(app).post(`${FILE}/d-1/review`).set(await authFor("compliance")).send(body);
    expect((await review({ decision: "accepted" })).status).toBe(200);
    expect(clients.compliance.reviewDocument.mock.calls[0]![1]).toMatchObject({ transactionId: "t-1", documentId: "d-1", decision: compliance.ReviewDecision.ACCEPTED });
    await review({ decision: "rejected", reason: "Blurred" });
    expect(clients.compliance.reviewDocument.mock.calls[1]![1]).toMatchObject({ decision: compliance.ReviewDecision.REJECTED, reason: "Blurred" });

    const without = await review({ decision: "rejected" });
    expect(without.status).toBe(400);
    expect(without.body.error.fields).toEqual([{ field: "reason", message: "Give a reason." }]);
    expect(audits()).toEqual([expect.objectContaining({ action: "document.reject", outcome: "failure", details: { documentId: "d-1", status: "400" } })]);
  });

  test("a dependency that is down is named", async () => {
    const { app, clients } = makeApp();
    clients.compliance.uploadDocument.mockRejectedValueOnce(new common.Unavailable({ message: "document storage did not answer", dependency: "document storage" }));
    const res = await upload(app);
    expect(res.status).toBe(503);
    expect(res.body.error.message).toBe("Can't reach document storage right now. Try again.");
  });
});

test("GET /compliance/files maps the state and the page", async () => {
  const { app, clients } = makeApp();
  const auth = await authFor("compliance");
  const res = await request(app).get("/api/v3/compliance/files?state=needs_review&page=2").set(auth);
  expect(res.body).toEqual({
    items: [{ transactionId: "t-1", address: "12 Harbour St", closingDate: "2027-02-15", state: "needs_review", readyItems: 2, acceptedItems: 3, totalItems: 6 }],
    page: { page: 1, pageSize: 20, total: 1 },
  });
  expect(clients.compliance.listFiles.mock.calls[0]!.slice(1)).toEqual([
    expect.objectContaining({ state: compliance.FileState.NEEDS_REVIEW }),
    expect.objectContaining({ page: 2, pageSize: 20 }),
  ]);
  await request(app).get("/api/v3/compliance/files").set(auth);
  expect(clients.compliance.listFiles.mock.calls[1]![1].state ?? undefined).toBeUndefined();
  expect((await request(app).get("/api/v3/compliance/files?state=lost").set(auth)).status).toBe(400);
});
```

Create `platform/gateway/src/clients.test.ts`:

```ts
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, test } from "@jest/globals";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { createServiceApp, ThriftCallError } from "@brokerflow/observability";
import { createThriftClients } from "./clients.js";
import { config, PDF, sampleComplianceFile } from "./test-helpers.js";

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

test("files get their own, longer time limit", async () => {
  const slow = <T>(answer: T) => new Promise<T>((resolve) => void setTimeout(() => resolve(answer), 300));
  const handler = {
    getComplianceFile: (_rc: unknown, _transactionId: string) => slow(sampleComplianceFile()),
    uploadDocument: (_rc: unknown, _req: unknown) => slow(sampleComplianceFile()),
    getDocumentContent: (_rc: unknown, _transactionId: string, _documentId: string) =>
      slow(new compliance.DocumentContent({ fileName: "a.pdf", contentType: "application/pdf", content: PDF })),
  };
  server = createServiceApp({ processor: new ComplianceService.Processor(handler) }).listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
  const clients = createThriftClients({ ...config, timeoutMs: 100, fileTimeoutMs: 5000, serviceUrls: { ...config.serviceUrls, "compliance-node": url } });
  const rc = new common.RequestContext({ requestId: "r-1", userId: "u-1", role: "coordinator", correlationId: "c-1" });

  await expect(clients.compliance.getComplianceFile(rc, "t-1")).rejects.toBeInstanceOf(ThriftCallError);
  expect((await clients.compliance.getDocumentContent(rc, "t-1", "d-1")).content.equals(PDF)).toBe(true);
  const req = new compliance.UploadDocumentRequest({ transactionId: "t-1", item: compliance.ChecklistItemType.LOAN_APPROVAL, fileName: "a.pdf", content: PDF });
  expect((await clients.compliance.uploadDocument(rc, req)).items).toHaveLength(6);
});
```

In `platform/gateway/src/permissions.test.ts`, replace:

```ts
import { authFor, createBodyFor, makeApp, onboardBody, registerBody, userFor } from "./test-helpers.js";

type Method = "get" | "post" | "put";
const ROUTES: { method: Method; path: string; permission: keyof typeof permissions; body?: (role: Role) => object }[] = [
```

with:

```ts
import { authFor, createBodyFor, makeApp, onboardBody, PDF, registerBody, userFor } from "./test-helpers.js";

type Method = "get" | "post" | "put";
const ROUTES: { method: Method; path: string; permission: keyof typeof permissions; body?: (role: Role) => object; type?: string }[] = [
```

In `platform/gateway/src/permissions.test.ts`, replace:

```ts
  { method: "post", path: "/api/v3/transactions/from-offer", permission: "transaction:create", body: () => ({ offerId: "o-1", closingDate: "2027-02-15" }) },
];
```

with:

```ts
  { method: "post", path: "/api/v3/transactions/from-offer", permission: "transaction:create", body: () => ({ offerId: "o-1", closingDate: "2027-02-15" }) },
  { method: "get", path: "/api/v3/transactions/t-1/documents", permission: "transaction:read" },
  { method: "get", path: "/api/v3/transactions/t-1/documents/d-1/content", permission: "transaction:read" },
  { method: "post", path: "/api/v3/transactions/t-1/documents?item=loan_approval", permission: "document:upload", body: () => PDF, type: "application/pdf" },
  { method: "post", path: "/api/v3/transactions/t-1/checklist", permission: "checklist:manage", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/documents/d-1/signatures", permission: "checklist:manage", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/signers/s-1/sign", permission: "checklist:manage", body: () => ({}) },
  { method: "post", path: "/api/v3/transactions/t-1/documents/d-1/review", permission: "compliance:review", body: () => ({ decision: "accepted" }) },
  { method: "post", path: "/api/v3/transactions/t-1/checklist/approve", permission: "compliance:review", body: () => ({}) },
  { method: "get", path: "/api/v3/compliance/files", permission: "compliance:review" },
];
```

In `platform/gateway/src/permissions.test.ts`, replace:

```ts
        const res = await request(app)[route.method](route.path).set(await authFor(role)).send(route.body?.(role));
```

with:

```ts
        const req = request(app)[route.method](route.path).set(await authFor(role));
        if (route.type) req.type(route.type);
        const res = await req.send(route.body?.(role));
```

In `platform/gateway/src/permissions.test.ts`, replace:

```ts
    await request(app).post("/api/v3/transactions/t-1/milestones/m-1/complete").set(await authFor("finance")).send({});
    expect(audits()).toEqual([
```

with:

```ts
    await request(app).post("/api/v3/transactions/t-1/milestones/m-1/complete").set(await authFor("finance")).send({});
    await request(app).post("/api/v3/transactions/t-1/checklist/approve").set(await authFor("coordinator")).send({});
    expect(audits()).toEqual([
```

In `platform/gateway/src/permissions.test.ts`, replace:

```ts
      expect.objectContaining({ actorId: "u-finance", action: "milestone.complete", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
```

with:

```ts
      expect.objectContaining({ actorId: "u-finance", action: "milestone.complete", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
      expect.objectContaining({ actorId: "u-coordinator", action: "compliance.review", outcome: "denied", resourceType: "transaction", resourceId: "t-1" }),
```

- [ ] **Step 3: Run them to see them fail**

Run: `npm test -w @brokerflow/gateway -- documents clients permissions --coverage=false`
Expected: FAIL: the clients have no `getComplianceFile`, `fileTimeoutMs` is not in the config, and the routes answer 404.

- [ ] **Step 4: Add the calls**

In `platform/gateway/src/config.ts`, replace:

```ts
  timeoutMs: number;
  serviceUrls: Record<ServiceName, string>;
```

with:

```ts
  timeoutMs: number;
  /** For a call that carries a document's bytes. */
  fileTimeoutMs: number;
  serviceUrls: Record<ServiceName, string>;
```

In `platform/gateway/src/config.ts`, replace:

```ts
    timeoutMs: int(env, "SERVICE_TIMEOUT_MS", 5000),
```

with:

```ts
    timeoutMs: int(env, "SERVICE_TIMEOUT_MS", 5000),
    fileTimeoutMs: int(env, "SERVICE_FILE_TIMEOUT_MS", 25_000),
```

In `platform/gateway/service.yaml`, replace:

```yaml
    - SERVICE_TIMEOUT_MS
```

with:

```yaml
    - SERVICE_TIMEOUT_MS
    - SERVICE_FILE_TIMEOUT_MS
```

In `platform/gateway/src/clients.ts`, replace:

```ts
type Listing = InstanceType<typeof property.Listing>;
```

with:

```ts
type ComplianceFile = InstanceType<typeof compliance.ComplianceFile>;
type Listing = InstanceType<typeof property.Listing>;
```

In `platform/gateway/src/clients.ts`, replace:

```ts
    ): Promise<InstanceType<typeof compliance.AuditPage>>;
  };
```

with:

```ts
    ): Promise<InstanceType<typeof compliance.AuditPage>>;
    getComplianceFile(rc: RequestContext, transactionId: string): Promise<ComplianceFile>;
    getDocumentContent(rc: RequestContext, transactionId: string, documentId: string): Promise<InstanceType<typeof compliance.DocumentContent>>;
    uploadDocument(rc: RequestContext, req: InstanceType<typeof compliance.UploadDocumentRequest>): Promise<ComplianceFile>;
    generateChecklist(rc: RequestContext, transactionId: string): Promise<ComplianceFile>;
    sendForSignature(rc: RequestContext, transactionId: string, documentId: string): Promise<ComplianceFile>;
    recordSignature(rc: RequestContext, transactionId: string, signerId: string): Promise<ComplianceFile>;
    reviewDocument(rc: RequestContext, req: InstanceType<typeof compliance.ReviewDocumentRequest>): Promise<ComplianceFile>;
    approveFile(rc: RequestContext, transactionId: string): Promise<ComplianceFile>;
    listFiles(
      rc: RequestContext,
      filter: InstanceType<typeof compliance.FileFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof compliance.FilePage>>;
  };
```

In `platform/gateway/src/clients.ts`, replace:

```ts
  const options = (rc: RequestContext) => ({
    timeoutMs: config.timeoutMs,
```

with:

```ts
  const options = (rc: RequestContext, timeoutMs = config.timeoutMs) => ({
    timeoutMs,
```

In `platform/gateway/src/clients.ts`, replace:

```ts
  const onCompliance = <T>(rc: RequestContext, call: (c: ComplianceClient) => Promise<T>) =>
    callThrift(ComplianceService as ServiceModule<ComplianceClient>, complianceUrl, call, options(rc));
```

with:

```ts
  const onCompliance = <T>(rc: RequestContext, call: (c: ComplianceClient) => Promise<T>, timeoutMs?: number) =>
    callThrift(ComplianceService as ServiceModule<ComplianceClient>, complianceUrl, call, options(rc, timeoutMs));
```

In `platform/gateway/src/clients.ts`, replace:

```ts
      listAuditEvents: (rc, filter, page) => onCompliance(rc, (c) => c.listAuditEvents(rc, filter, page)),
```

with:

```ts
      listAuditEvents: (rc, filter, page) => onCompliance(rc, (c) => c.listAuditEvents(rc, filter, page)),
      getComplianceFile: (rc, id) => onCompliance(rc, (c) => c.getComplianceFile(rc, id)),
      getDocumentContent: (rc, id, documentId) => onCompliance(rc, (c) => c.getDocumentContent(rc, id, documentId), config.fileTimeoutMs),
      uploadDocument: (rc, req) => onCompliance(rc, (c) => c.uploadDocument(rc, req), config.fileTimeoutMs),
      generateChecklist: (rc, id) => onCompliance(rc, (c) => c.generateChecklist(rc, id)),
      sendForSignature: (rc, id, documentId) => onCompliance(rc, (c) => c.sendForSignature(rc, id, documentId)),
      recordSignature: (rc, id, signerId) => onCompliance(rc, (c) => c.recordSignature(rc, id, signerId)),
      reviewDocument: (rc, req) => onCompliance(rc, (c) => c.reviewDocument(rc, req)),
      approveFile: (rc, id) => onCompliance(rc, (c) => c.approveFile(rc, id)),
      listFiles: (rc, filter, page) => onCompliance(rc, (c) => c.listFiles(rc, filter, page)),
```

- [ ] **Step 5: Write the mapper and the routes**

Create `platform/gateway/src/mappers/documents.ts`:

```ts
import type {
  ChecklistItem as ChecklistItemDto,
  ComplianceFile as ComplianceFileDto,
  ComplianceFilePage,
  DocumentVersion as DocumentVersionDto,
} from "@brokerflow/api-contracts";
import { compliance } from "@brokerflow/contracts";
import { enumName, optional, toPageInfo } from "./common.js";

function toVersionDto(d: InstanceType<typeof compliance.Document>): DocumentVersionDto {
  return optional({
    id: d.id,
    version: d.version,
    fileName: d.fileName,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    sha256: d.sha256,
    uploadedBy: d.uploadedBy,
    uploadedAt: d.uploadedAt,
    sentForSignatureAt: d.sentForSignatureAt,
    signers: d.signers.map((s) =>
      optional({ id: s.id, role: enumName(compliance.SignerRole, s.role), name: s.name, signedAt: s.signedAt, recordedBy: s.recordedBy }),
    ),
    review:
      d.review &&
      optional({
        decision: enumName(compliance.ReviewDecision, d.review.decision),
        reason: d.review.reason,
        reviewerId: d.review.reviewerId,
        decidedAt: d.review.decidedAt,
      }),
  }) as DocumentVersionDto;
}

export function toComplianceFileDto(file: InstanceType<typeof compliance.ComplianceFile>): ComplianceFileDto {
  return optional({
    transactionId: file.transactionId,
    items: file.items.map(
      (item): ChecklistItemDto => ({
        type: enumName(compliance.ChecklistItemType, item.type),
        signedBy: item.signedBy.map((role) => enumName(compliance.SignerRole, role)),
        status: enumName(compliance.ItemStatus, item.status),
        versions: item.versions.map(toVersionDto),
      }),
    ),
    state: file.state == null ? undefined : enumName(compliance.FileState, file.state),
    generatedBy: file.generatedBy,
    generatedAt: file.generatedAt,
    approvedBy: file.approvedBy,
    approvedAt: file.approvedAt,
  }) as ComplianceFileDto;
}

export function toFilePageDto(page: InstanceType<typeof compliance.FilePage>): ComplianceFilePage {
  return {
    items: page.items.map((f) => ({
      transactionId: f.transactionId,
      address: f.address,
      closingDate: f.closingDate,
      state: enumName(compliance.FileState, f.state),
      readyItems: f.readyItems,
      acceptedItems: f.acceptedItems,
      totalItems: f.totalItems,
    })),
    page: toPageInfo(page.page),
  };
}
```

Create `platform/gateway/src/routes/documents.ts`:

```ts
import Router from "@koa/router";
import type { Context } from "koa";
import {
  CHECKLIST_ITEM_TITLES,
  ComplianceFilesQuery,
  DOCUMENT_TYPES,
  FILE_TOO_LARGE,
  MAX_DOCUMENT_BYTES,
  ReviewDocumentRequest,
  UploadDocumentQuery,
  WRONG_FILE_TYPE,
} from "@brokerflow/api-contracts";
import { compliance } from "@brokerflow/contracts";
import { BodyTooLargeError, readBody } from "@brokerflow/observability";
import { audited, type Audit } from "../audit.js";
import type { ServiceClients } from "../clients.js";
import { ApiError, parseOr400 } from "../errors.js";
import { enumValue, toThriftPage } from "../mappers/common.js";
import { toComplianceFileDto, toFilePageDto } from "../mappers/documents.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

type ComplianceFile = InstanceType<typeof compliance.ComplianceFile>;

/** The file's name, percent-encoded in a header: names can be personal, and addresses end up in logs. */
function fileNameOf(ctx: Context): string {
  try {
    return decodeURIComponent(ctx.get("X-File-Name"));
  } catch {
    throw new ApiError(400, "validation_failed", "The file name is invalid", [
      { field: "fileName", message: "Use a file name of 1 to 200 characters." },
    ]);
  }
}

async function readDocument(ctx: Context): Promise<Buffer> {
  try {
    return await readBody(ctx.req, MAX_DOCUMENT_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLargeError) throw new ApiError(413, "file_too_large", FILE_TOO_LARGE);
    throw err;
  }
}

/** A transaction's documents, checklist, signatures and reviews, and the reviewer's list (ADR-011). */
export function documentRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canRead = requirePermission("transaction:read", audit, transactionResource);
  const canUpload = requirePermission("document:upload", audit, transactionResource);
  const canManage = requirePermission("checklist:manage", audit, transactionResource);
  const canReview = requirePermission("compliance:review", audit, transactionResource);

  /** Runs a change and answers with the whole file. compliance-node records what it did; a failure is recorded here. */
  const change = (ctx: Context, action: string, details: Record<string, string>, run: (transactionId: string) => Promise<ComplianceFile>) => {
    const id = (ctx.params as { id: string }).id;
    return audited(ctx, audit, { action, resourceType: "transaction", resourceId: id, details }, async () => {
      ctx.body = toComplianceFileDto(await run(id));
    });
  };

  // compliance-node answers reads for any transaction. Loading the transaction first applies the caller's scope.
  router.get("/transactions/:id/documents", canRead, async (ctx) => {
    const rc = requestContext(ctx);
    await clients.transaction.getTransaction(rc, ctx.params.id!);
    ctx.body = toComplianceFileDto(await clients.compliance.getComplianceFile(rc, ctx.params.id!));
  });

  router.get("/transactions/:id/documents/:documentId/content", canRead, async (ctx) => {
    const { id, documentId } = ctx.params as { id: string; documentId: string };
    const rc = requestContext(ctx);
    await clients.transaction.getTransaction(rc, id);
    const { fileName, contentType, content } = await clients.compliance.getDocumentContent(rc, id, documentId);
    ctx.set({ "Content-Type": contentType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
    ctx.attachment(fileName, { type: "inline" });
    ctx.body = content;
  });

  // The body is the file itself. Everything that can be refused without it is checked before it is read.
  router.post("/transactions/:id/documents", canUpload, async (ctx) => {
    const item = UploadDocumentQuery.safeParse(ctx.query).data?.item;
    await change(ctx, "document.upload", item ? { item: CHECKLIST_ITEM_TITLES[item] } : {}, async (transactionId) => {
      if (!ctx.is([...DOCUMENT_TYPES])) throw new ApiError(415, "unsupported_media_type", WRONG_FILE_TYPE);
      const query = parseOr400(UploadDocumentQuery, ctx.query, "Query is invalid");
      const fileName = fileNameOf(ctx);
      const content = await readDocument(ctx);
      const req = new compliance.UploadDocumentRequest({
        transactionId,
        item: enumValue(compliance.ChecklistItemType, query.item),
        fileName,
        content,
      });
      return clients.compliance.uploadDocument(requestContext(ctx), req);
    });
  });

  router.post("/transactions/:id/checklist", canManage, (ctx) =>
    change(ctx, "checklist.generate", {}, (id) => clients.compliance.generateChecklist(requestContext(ctx), id)),
  );

  router.post("/transactions/:id/documents/:documentId/signatures", canManage, (ctx) => {
    const documentId = ctx.params.documentId!;
    return change(ctx, "signature.request", { documentId }, (id) => clients.compliance.sendForSignature(requestContext(ctx), id, documentId));
  });

  router.post("/transactions/:id/signers/:signerId/sign", canManage, (ctx) => {
    const signerId = ctx.params.signerId!;
    return change(ctx, "signature.record", { signerId }, (id) => clients.compliance.recordSignature(requestContext(ctx), id, signerId));
  });

  router.post("/transactions/:id/documents/:documentId/review", canReview, (ctx) => {
    const documentId = ctx.params.documentId!;
    const rejecting = (ctx.request.body as { decision?: unknown } | undefined)?.decision === "rejected";
    return change(ctx, rejecting ? "document.reject" : "document.accept", { documentId }, async (transactionId) => {
      const body = parseOr400(ReviewDocumentRequest, ctx.request.body ?? {});
      const req = new compliance.ReviewDocumentRequest({
        transactionId,
        documentId,
        decision: enumValue(compliance.ReviewDecision, body.decision),
        reason: body.decision === "rejected" ? body.reason : undefined,
      });
      return clients.compliance.reviewDocument(requestContext(ctx), req);
    });
  });

  router.post("/transactions/:id/checklist/approve", canReview, (ctx) =>
    change(ctx, "checklist.approve", {}, (id) => clients.compliance.approveFile(requestContext(ctx), id)),
  );

  router.get("/compliance/files", requirePermission("compliance:review", audit), async (ctx) => {
    const query = parseOr400(ComplianceFilesQuery, ctx.query, "Query is invalid");
    const filter = new compliance.FileFilter({ state: query.state && enumValue(compliance.FileState, query.state) });
    ctx.body = toFilePageDto(await clients.compliance.listFiles(requestContext(ctx), filter, toThriftPage(query)));
  });

  return router;
}
```

In `platform/gateway/src/app.ts`, replace:

```ts
import { authRoutes } from "./routes/auth.js";
```

with:

```ts
import { authRoutes } from "./routes/auth.js";
import { documentRoutes } from "./routes/documents.js";
```

In `platform/gateway/src/app.ts`, replace:

```ts
    transactionRoutes(clients, audit),
```

with:

```ts
    transactionRoutes(clients, audit),
    documentRoutes(clients, audit),
```

- [ ] **Step 6: Run the tests, lint, and the descriptor check**

Run: `npm test -w @brokerflow/gateway && npm run lint -w @brokerflow/gateway && npm run validate:descriptors`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add platform/gateway/src platform/gateway/service.yaml
git commit -m "feat(gateway): the routes for documents, signatures and reviews" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Files through the web server

**Files:**
- Modify: `apps/web-server/src/{config,gateway-client,app,test-gateway}.ts`, `apps/web-server/src/routes/bff.ts`, `apps/web-server/service.yaml`
- Test: `apps/web-server/src/documents.test.ts`

**Interfaces:**
- Consumes: `readBody`, `BodyTooLargeError` (Task 2); `DOCUMENT_TYPES`, `MAX_DOCUMENT_BYTES`, `FILE_TOO_LARGE`, `WRONG_FILE_TYPE` (Task 7).
- Produces: `POST /bff/api/transactions/:id/documents?item=` takes the file as its body, with its name percent-encoded in `X-File-Name`. `GET /bff/api/transactions/:id/documents/:documentId/content` streams the bytes. The other document routes go through the existing pass-through.
- Produces: `GatewayRequest.file?: { content: Buffer; contentType: string; name: string }`; `openDocument(baseUrl, path, req, timeoutMs): Promise<GatewayResponse & { stream?: Readable }>`; `BffConfig.gatewayFileTimeoutMs` from `GATEWAY_FILE_TIMEOUT_MS` (30000).

- [ ] **Step 1: Teach the fake gateway about files**

In `apps/web-server/src/test-gateway.ts`, replace:

```ts
import request from "supertest";
import { createApp } from "./app.js";
```

with:

```ts
import request from "supertest";
import { readBody } from "@brokerflow/observability";
import { createApp } from "./app.js";
```

In `apps/web-server/src/test-gateway.ts`, replace:

```ts
export interface Seen {
```

with:

```ts
/** What the fake gateway answers for any document's content. */
export const DOCUMENT = Buffer.from("%PDF-1.4\n\u0000\u0001ÿ\n%%EOF\n", "latin1");

export interface Seen {
```

In `apps/web-server/src/test-gateway.ts`, replace:

```ts
  /** While set, GET /transactions answers only once this resolves: a request still in flight. */
```

with:

```ts
  /** Milliseconds the document routes wait before answering. */
  fileDelayMs: number;
  /** While set, GET /transactions answers only once this resolves: a request still in flight. */
```

In `apps/web-server/src/test-gateway.ts`, replace:

```ts
    refreshDelayMs: 0,
  };
```

with:

```ts
    refreshDelayMs: 0,
    fileDelayMs: 0,
  };
```

In `apps/web-server/src/test-gateway.ts`, replace:

```ts
  app.use(router.routes());

  const server: Server
```

with:

```ts
  router.post("/api/v3/transactions/:id/documents", async (ctx) => {
    const content = await readBody(ctx.req);
    await new Promise((r) => setTimeout(r, state.fileDelayMs));
    ctx.body = { type: ctx.get("Content-Type"), name: ctx.get("X-File-Name"), content: content.toString("base64") };
  });
  router.get("/api/v3/transactions/:id/documents/:documentId/content", (ctx) => {
    if (ctx.params.documentId === "missing") {
      ctx.status = 404;
      ctx.body = { error: { code: "not_found", message: "document missing not found" } };
      return;
    }
    ctx.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="deal.pdf"',
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "X-Internal": "not for the browser",
    });
    ctx.body = DOCUMENT;
  });
  app.use(router.routes());

  const server: Server
```

- [ ] **Step 2: Write the failing tests**

Create `apps/web-server/src/documents.test.ts`:

```ts
import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@jest/globals";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { createApp } from "./app.js";
import { MemorySessionStore } from "./session.js";
import { browser, DOCUMENT, makeConfig, signedIn, startFakeGateway, type FakeGateway } from "./test-gateway.js";

const UPLOAD = "/bff/api/transactions/t-1/documents";
const CONTENT = `${UPLOAD}/d-1/content`;

let gw: FakeGateway;
beforeAll(async () => {
  gw = await startFakeGateway();
});
afterAll(() => gw.close());
beforeEach(() => {
  gw.seen.length = 0;
  gw.refreshWorks = true;
  gw.fileDelayMs = 0;
});

type Browser = ReturnType<typeof browser>;
const upload = (b: Browser, body: Buffer | string = DOCUMENT, type = "application/pdf", path = UPLOAD) =>
  b
    .post(`${path}?item=loan_approval`)
    // As browsers send it. Otherwise Node closes the connection with an early answer, and the client sees a reset.
    .set("Connection", "keep-alive")
    .set("Content-Type", type)
    .set("X-File-Name", "deal%20%F0%9F%8F%A0.pdf")
    .send(body);

describe("uploading a document", () => {
  it("forwards the bytes, the type, the name and the item", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await upload(b);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ type: "application/pdf", name: "deal%20%F0%9F%8F%A0.pdf", content: DOCUMENT.toString("base64") });
    const [seen] = gw.calls("/api/v3/transactions/t-1/documents");
    expect(seen).toMatchObject({ method: "POST", url: "/api/v3/transactions/t-1/documents?item=loan_approval", auth: expect.stringMatching(/^Bearer at-/) });
    expect(seen!.correlationId).toBe(res.headers["x-correlation-id"]);
  });

  it("sends the same bytes again after refreshing the access token", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear();
    const res = await upload(b);
    expect(res.status).toBe(200);
    expect(res.body.content).toBe(DOCUMENT.toString("base64"));
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(2);
  });

  it.each(["application/json", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain"])("refuses the type %s", async (type) => {
    const { b } = await signedIn(makeConfig(gw.url));
    // The router also takes these spellings of the path, so the guard must too.
    for (const path of [UPLOAD, `${UPLOAD}/`, UPLOAD.replace("documents", "Documents")]) {
      const res = await upload(b, "{}", type, path);
      expect(res.status).toBe(415);
      expect(res.body.error).toEqual({ code: "unsupported_media_type", message: WRONG_FILE_TYPE });
    }
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(0);
  });

  it("every other change still takes JSON only", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    for (const path of ["/bff/api/transactions", "/bff/api/transactions/t-1/checklist", "/bff/api/transactions/t-1/documents/d-1/review", "/bff/logout"]) {
      const res = await upload(b, DOCUMENT, "application/pdf", path);
      expect(res.status).toBe(415);
      expect(res.body.error.message).toBe("Send JSON");
    }
    expect((await b.put(UPLOAD).type("application/pdf").send(DOCUMENT)).status).toBe(415);
  });

  it("refuses more than 10 MB without calling the gateway", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await upload(b, Buffer.alloc(MAX_DOCUMENT_BYTES + 1));
    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: { code: "file_too_large", message: FILE_TOO_LARGE }, requestId: expect.any(String) });
    expect(gw.calls("/api/v3/transactions/t-1/documents")).toHaveLength(0);
  });

  it("checks the session before the body arrives", async () => {
    const server = createServer(createApp({ config: makeConfig(gw.url), sessions: new MemorySessionStore() }).callback()).listen(0, "127.0.0.1");
    await once(server, "listening");
    const req = httpRequest({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      method: "POST",
      path: UPLOAD,
      headers: { "Content-Type": "application/pdf", "Content-Length": 1000 },
    });
    req.flushHeaders(); // and never a body
    const [res] = (await once(req, "response")) as [IncomingMessage];
    expect(res.statusCode).toBe(401);
    req.destroy();
    server.close();
  });

  it("waits longer for a file than for anything else", async () => {
    const { b } = await signedIn(makeConfig(gw.url, { GATEWAY_TIMEOUT_MS: "150" }));
    gw.fileDelayMs = 400;
    expect((await upload(b)).status).toBe(200);
  });
});

describe("opening a document", () => {
  it("streams the bytes with the headers that keep them a document", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const res = await b.get(CONTENT).responseType("blob");
    expect(res.status).toBe(200);
    expect((res.body as Buffer).equals(DOCUMENT)).toBe(true);
    expect(res.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-length": String(DOCUMENT.length),
      "content-disposition": 'inline; filename="deal.pdf"',
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    });
    expect(res.headers).not.toHaveProperty("x-internal");
  });

  it("refreshes the access token like any other call", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    gw.validAccess.clear();
    const res = await b.get(CONTENT).responseType("blob");
    expect((res.body as Buffer).equals(DOCUMENT)).toBe(true);
  });

  it("answers errors as JSON, and 401 without a session", async () => {
    const { b } = await signedIn(makeConfig(gw.url));
    const missing = await b.get(`${UPLOAD}/missing/content`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.message).toBe("document missing not found");
    expect((await browser(makeConfig(gw.url)).get(CONTENT)).status).toBe(401);
  });

  it("answers 502 when the gateway is unreachable", async () => {
    const config = makeConfig(gw.url);
    const { b } = await signedIn(config);
    config.gatewayUrl = "http://127.0.0.1:1";
    for (const res of [await b.get(CONTENT), await upload(b)]) {
      expect(res.status).toBe(502);
      expect(res.body.error.code).toBe("gateway_unavailable");
    }
  });
});
```

- [ ] **Step 3: Run them to see them fail**

Run: `npm test -w @brokerflow/web-server -- documents --coverage=false`
Expected: FAIL: uploads answer 415 "Send JSON", and a document's content answers as JSON.

- [ ] **Step 4: Carry files to and from the gateway**

In `apps/web-server/src/config.ts`, replace:

```ts
  gatewayTimeoutMs: number;
```

with:

```ts
  gatewayTimeoutMs: number;
  /** For a request that carries a document's bytes. */
  gatewayFileTimeoutMs: number;
```

In `apps/web-server/src/config.ts`, replace:

```ts
    gatewayTimeoutMs: Number.parseInt(env.GATEWAY_TIMEOUT_MS ?? "10000", 10),
```

with:

```ts
    gatewayTimeoutMs: Number.parseInt(env.GATEWAY_TIMEOUT_MS ?? "10000", 10),
    gatewayFileTimeoutMs: Number.parseInt(env.GATEWAY_FILE_TIMEOUT_MS ?? "30000", 10),
```

In `apps/web-server/service.yaml`, replace:

```yaml
    - GATEWAY_TIMEOUT_MS
```

with:

```yaml
    - GATEWAY_TIMEOUT_MS
    - GATEWAY_FILE_TIMEOUT_MS
```

In `apps/web-server/src/gateway-client.ts`, replace:

```ts
import type { Context } from "koa";
import { LoginResponse } from "@brokerflow/api-contracts";
import type { SessionData } from "./session.js";

export interface GatewayRequest {
  method?: string;
  body?: unknown;
```

with:

```ts
import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import type { Context } from "koa";
import { LoginResponse } from "@brokerflow/api-contracts";
import type { SessionData } from "./session.js";

export interface GatewayRequest {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, in place of a JSON body. The name is percent-encoded. */
  file?: { content: Buffer; contentType: string; name: string };
```

In `apps/web-server/src/gateway-client.ts`, replace:

```ts
/** APIv3 client used by the web server. Returns the gateway's status and JSON body as-is. */
export async function callGateway(baseUrl: string, path: string, req: GatewayRequest, timeoutMs: number): Promise<GatewayResponse> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (req.body !== undefined) headers["Content-Type"] = "application/json";
```

with:

```ts
async function send(baseUrl: string, path: string, req: GatewayRequest, timeoutMs: number): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (req.body !== undefined) headers["Content-Type"] = "application/json";
  if (req.file) {
    headers["Content-Type"] = req.file.contentType;
    headers["X-File-Name"] = req.file.name;
  }
```

In `apps/web-server/src/gateway-client.ts`, replace:

```ts
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: req.method ?? "GET",
      headers,
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new GatewayUnavailableError(err instanceof Error ? err.message : String(err));
  }
  const text = await res.text();
```

with:

```ts
  const json = req.body === undefined ? undefined : JSON.stringify(req.body);
  try {
    return await fetch(`${baseUrl}${path}`, {
      method: req.method ?? "GET",
      headers,
      body: req.file ? new Uint8Array(req.file.content) : json,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new GatewayUnavailableError(err instanceof Error ? err.message : String(err));
  }
}

async function readJson(res: Response): Promise<GatewayResponse> {
  const text = await res.text();
```

In `apps/web-server/src/gateway-client.ts`, replace:

```ts
  return { status: res.status, body, headers: res.headers };
}

/** Parses
```

with:

```ts
  return { status: res.status, body, headers: res.headers };
}

/** APIv3 client used by the web server. Returns the gateway's status and JSON body as-is. */
export async function callGateway(baseUrl: string, path: string, req: GatewayRequest, timeoutMs: number): Promise<GatewayResponse> {
  return readJson(await send(baseUrl, path, req, timeoutMs));
}

/** A document's bytes as a stream, so that they need not fit in memory here. Any answer but 200 is JSON, as everywhere. */
export async function openDocument(
  baseUrl: string,
  path: string,
  req: GatewayRequest,
  timeoutMs: number,
): Promise<GatewayResponse & { stream?: Readable }> {
  const res = await send(baseUrl, path, req, timeoutMs);
  if (res.status !== 200 || !res.body) return readJson(res);
  return { status: 200, body: undefined, headers: res.headers, stream: Readable.fromWeb(res.body as ReadableStream) };
}

/** Parses
```

In `apps/web-server/src/gateway-client.ts`, replace:

```ts
export async function withFreshToken(
  ctx: Context,
  deps: { refresher: TokenRefresher; now: () => number; call: GatewayCall },
  run: (accessToken: string) => Promise<GatewayResponse>,
): Promise<GatewayResponse | undefined> {
```

with:

```ts
export async function withFreshToken<T extends GatewayResponse>(
  ctx: Context,
  deps: { refresher: TokenRefresher; now: () => number; call: GatewayCall },
  run: (accessToken: string) => Promise<T>,
): Promise<T | undefined> {
```

- [ ] **Step 5: Add the two routes**

In `apps/web-server/src/routes/bff.ts`, replace:

```ts
import { LoginResponse } from "@brokerflow/api-contracts";
import type { BffConfig } from "../config.js";
import {
  callGateway,
  parseExperiments,
```

with:

```ts
import { FILE_TOO_LARGE, LoginResponse, MAX_DOCUMENT_BYTES } from "@brokerflow/api-contracts";
import { BodyTooLargeError, readBody } from "@brokerflow/observability";
import type { BffConfig } from "../config.js";
import {
  callGateway,
  openDocument,
  parseExperiments,
```

In `apps/web-server/src/routes/bff.ts`, replace:

```ts
export function bffRoutes({ config, refresher, now }: BffRouteDeps): Router {
  const router = new Router({ prefix: "/bff" });

  const gateway = (ctx: Context) => (path: string, req: GatewayRequest) =>
    callGateway(
      config.gatewayUrl,
      path,
      { ...req, requestId: ctx.state.requestId as string, correlationId: ctx.state.correlationId as string },
      config.gatewayTimeoutMs,
    );

  /** A gateway call as the signed-in user, with transparent token refresh. Answers 401 when that fails. */
  const forUser = async (ctx: Context, path: string, req: GatewayRequest = {}) => {
    const call = gateway(ctx);
    const res = await withFreshToken(ctx, { refresher, now, call }, (token) => call(path, { ...req, token }));
    if (!res) unauthorized(ctx);
    return res;
  };
```

with:

```ts
/** The headers a document keeps on its way to the browser. The gateway decides their values. */
const DOCUMENT_HEADERS = ["Content-Type", "Content-Length", "Content-Disposition", "X-Content-Type-Options", "Cache-Control"];

/** The gateway's path for a /bff/api request, with its query string. */
const apiPath = (ctx: Context) => `/api/v3${ctx.path.slice("/bff/api".length)}${ctx.search}`;

export function bffRoutes({ config, refresher, now }: BffRouteDeps): Router {
  const router = new Router({ prefix: "/bff" });

  const traced = (ctx: Context, req: GatewayRequest): GatewayRequest => ({
    ...req,
    requestId: ctx.state.requestId as string,
    correlationId: ctx.state.correlationId as string,
  });
  const gateway = (ctx: Context) => (path: string, req: GatewayRequest) =>
    callGateway(config.gatewayUrl, path, traced(ctx, req), req.file ? config.gatewayFileTimeoutMs : config.gatewayTimeoutMs);

  /** A gateway call as the signed-in user, with transparent token refresh. Answers 401 when that fails. */
  const asUser = async <T extends GatewayResponse>(ctx: Context, run: (token: string) => Promise<T>) => {
    const res = await withFreshToken(ctx, { refresher, now, call: gateway(ctx) }, run);
    if (!res) unauthorized(ctx);
    return res;
  };
  const forUser = (ctx: Context, path: string, req: GatewayRequest = {}) => asUser(ctx, (token) => gateway(ctx)(path, { ...req, token }));
```

In `apps/web-server/src/routes/bff.ts`, replace:

```ts
  // APIv3 pass-through for the signed-in user.
  router.all("/api/{*path}", async (ctx) => {
    const path = ctx.path.slice("/bff/api".length);
    const res = await forUser(ctx, `/api/v3${path}${ctx.search}`, {
```

with:

```ts
  // An upload's body is the file itself (ADR-011); app.ts lets only the three document types this far. It is kept
  // until the gateway answers, so that it can be sent again after a token refresh.
  router.post("/api/transactions/:id/documents", async (ctx) => {
    if (!(ctx.session as unknown as Partial<SessionData> | null)?.accessToken) return unauthorized(ctx);
    let content: Buffer;
    try {
      content = await readBody(ctx.req, MAX_DOCUMENT_BYTES);
    } catch (err) {
      if (!(err instanceof BodyTooLargeError)) throw err;
      ctx.status = 413;
      ctx.body = { error: { code: "file_too_large", message: FILE_TOO_LARGE }, requestId: ctx.state.requestId };
      return;
    }
    const file = { content, contentType: ctx.get("Content-Type"), name: ctx.get("X-File-Name") };
    const res = await forUser(ctx, apiPath(ctx), { method: "POST", file });
    if (res) passThrough(ctx, res);
  });

  router.get("/api/transactions/:id/documents/:documentId/content", async (ctx) => {
    const res = await asUser(ctx, (token) => openDocument(config.gatewayUrl, apiPath(ctx), traced(ctx, { token }), config.gatewayFileTimeoutMs));
    if (!res) return;
    if (!res.stream) return passThrough(ctx, res);
    ctx.body = res.stream;
    for (const name of DOCUMENT_HEADERS) {
      const value = res.headers.get(name);
      if (value) ctx.set(name, value);
    }
  });

  // APIv3 pass-through for the signed-in user.
  router.all("/api/{*path}", async (ctx) => {
    const res = await forUser(ctx, apiPath(ctx), {
```

In `apps/web-server/src/app.ts`, replace:

```ts
import session from "koa-session";
import { correlationMiddleware,
```

with:

```ts
import session from "koa-session";
import { DOCUMENT_TYPES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { correlationMiddleware,
```

In `apps/web-server/src/app.ts`, replace:

```ts
const SESSION_COOKIE = "bf.sid";
```

with:

```ts
const SESSION_COOKIE = "bf.sid";
/** The upload route, in every spelling the router takes: any case, with or without a final slash. */
const UPLOAD_PATH = /^\/bff\/api\/transactions\/[^/]+\/documents\/?$/i;
```

In `apps/web-server/src/app.ts`, replace:

```ts
  // CSRF guard: with SameSite=Strict cookies, also require JSON for every state-changing /bff call.
  app.use(async (ctx, next) => {
    if (ctx.path.startsWith("/bff") && !SAFE_METHODS.has(ctx.method) && !ctx.is("application/json")) {
      ctx.status = 415;
      ctx.body = { error: { code: "unsupported_media_type", message: "Send JSON" }, requestId: ctx.state.requestId };
      return;
    }
    await next();
  });
```

with:

```ts
  // CSRF guard: with SameSite=Strict cookies, also require a type another site's form can't send for every
  // state-changing /bff call. That is JSON, or for an upload one of the document types (never multipart/form-data).
  app.use(async (ctx, next) => {
    if (ctx.path.startsWith("/bff") && !SAFE_METHODS.has(ctx.method)) {
      const upload = ctx.method === "POST" && UPLOAD_PATH.test(ctx.path);
      if (!ctx.is(upload ? [...DOCUMENT_TYPES] : ["application/json"])) {
        ctx.status = 415;
        ctx.body = { error: { code: "unsupported_media_type", message: upload ? WRONG_FILE_TYPE : "Send JSON" }, requestId: ctx.state.requestId };
        return;
      }
    }
    await next();
  });
```

- [ ] **Step 6: Run the tests, lint, and the descriptor check**

Run: `npm test -w @brokerflow/web-server && npm run lint -w @brokerflow/web-server && npm run validate:descriptors`
Expected: PASS. (`redis-session.test.ts` starts a Redis container.)

- [ ] **Step 7: Commit**

```bash
git add apps/web-server/src apps/web-server/service.yaml
git commit -m "feat(web-server): carry documents to and from the gateway" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: The app's calls and words

**Files:**
- Modify: `apps/web-hydra/src/{api,format}.ts`, `apps/web-hydra/src/{audit-format,test-utils}.tsx`, `apps/web-hydra/src/components/StatusChip.tsx`
- Test: `apps/web-hydra/src/api.test.ts`, `apps/web-hydra/src/components/ActivitySection.test.tsx`

**Interfaces:**
- Consumes: the schemas of Task 7 and the web server's routes of Task 9.
- Produces (`api.ts`): types `ChecklistItem`, `ChecklistItemType`, `ComplianceFile`, `ComplianceFilePage`, `ComplianceFileSummary`, `DocumentSigner`, `DocumentVersion`, `ReviewDocumentRequest`; `api.complianceFile(id)`, `api.uploadDocument(id, item, file: File)`, `api.generateChecklist(id)`, `api.sendForSignature(id, documentId)`, `api.recordSignature(id, signerId)`, `api.reviewDocument(id, documentId, body)`, `api.approveFile(id)`, each answering a `ComplianceFile`; `api.complianceFiles({ state, page })`; `documentUrl(id, documentId): string`.
- Produces: `FILE_STATES` in `format.ts`; chips for every item status and file state; in `test-utils.tsx`: `documentVersion(over)`, `checklistItem(type, over)`, `complianceFile(over, items)`.

- [ ] **Step 1: Extend the test helpers**

In `apps/web-hydra/src/test-utils.tsx`, replace:

```tsx
import type { Agent, AuditEntry, Listing, Milestone, Offer, Permissions, SessionView, Transaction, User } from "./api";
```

with:

```tsx
import type {
  Agent,
  AuditEntry,
  ChecklistItem,
  ChecklistItemType,
  ComplianceFile,
  DocumentVersion,
  Listing,
  Milestone,
  Offer,
  Permissions,
  SessionView,
  Transaction,
  User,
} from "./api";
```

In `apps/web-hydra/src/test-utils.tsx`, replace:

```tsx
type Handler = MockResponse | ((init: RequestInit & { url: string }) => MockResponse);

/** Routes most pages trigger without a test asking about them. */
const DEFAULT_ROUTES: Record<string, Handler> = {
  "GET /bff/api/offers/ready-to-open": { body: { items: [] } },
};
```

with:

```tsx
type Handler = MockResponse | ((init: RequestInit & { url: string }) => MockResponse | Promise<MockResponse>);

/** Routes most pages trigger without a test asking about them. */
const DEFAULT_ROUTES: Record<string, Handler> = {
  "GET /bff/api/offers/ready-to-open": { body: { items: [] } },
  "GET /bff/api/transactions/d-1/documents": () => ({ body: complianceFile({ state: undefined }) }),
};
```

In `apps/web-hydra/src/test-utils.tsx`, replace:

```tsx
    const res = typeof handler === "function" ? handler({ ...init, url }) : handler;
```

with:

```tsx
    const res = typeof handler === "function" ? await handler({ ...init, url }) : handler;
```

In `apps/web-hydra/src/test-utils.tsx`, replace:

```tsx
  coordinator: { "transaction:read": "all", "transaction:create": "all", "milestone:complete": "all", "listing:read": "all" },
  compliance: { "transaction:read": "all", "audit:read": "all" },
```

with:

```tsx
  coordinator: {
    "transaction:read": "all",
    "transaction:create": "all",
    "milestone:complete": "all",
    "listing:read": "all",
    "document:upload": "all",
    "checklist:manage": "all",
  },
  compliance: { "transaction:read": "all", "audit:read": "all", "compliance:review": "all" },
```

In `apps/web-hydra/src/test-utils.tsx`, replace:

```tsx
  agent: { "transaction:read": "own", "transaction:create": "own", "listing:read": "own", "listing:write": "own" },
```

with:

```tsx
  agent: { "transaction:read": "own", "transaction:create": "own", "listing:read": "own", "listing:write": "own", "document:upload": "own" },
```

In `apps/web-hydra/src/test-utils.tsx`, replace:

```tsx
export function auditEntry(over: Partial<AuditEntry> = {}): AuditEntry {
```

with:

```tsx
export function documentVersion(over: Partial<DocumentVersion> = {}): DocumentVersion {
  return {
    id: "doc-1",
    version: 1,
    fileName: "deal.pdf",
    contentType: "application/pdf",
    sizeBytes: 1000,
    sha256: "abc",
    uploadedBy: "u-coordinator",
    uploadedAt: "2027-01-06T09:00:00.000Z",
    signers: [],
    ...over,
  };
}

const SIGNED_BY: Record<ChecklistItemType, ChecklistItem["signedBy"]> = {
  purchase_agreement: ["buyer", "seller"],
  seller_disclosure: ["seller", "buyer"],
  inspection_report: [],
  appraisal_report: [],
  loan_approval: [],
  closing_disclosure: ["buyer"],
};

export function checklistItem(type: ChecklistItemType, over: Partial<ChecklistItem> = {}): ChecklistItem {
  return { type, signedBy: SIGNED_BY[type], status: "missing", versions: [], ...over };
}

/** A generated checklist with nothing uploaded; pass the items that differ. */
export function complianceFile(over: Partial<ComplianceFile> = {}, items: ChecklistItem[] = []): ComplianceFile {
  const types = Object.keys(SIGNED_BY) as ChecklistItemType[];
  return {
    transactionId: "d-1",
    items: types.map((type) => items.find((item) => item.type === type) ?? checklistItem(type)),
    state: "waiting",
    ...over,
  };
}

export function auditEntry(over: Partial<AuditEntry> = {}): AuditEntry {
```

- [ ] **Step 2: Write the failing tests**

In `apps/web-hydra/src/api.test.ts`, replace:

```ts
import { api, ApiError } from "./api";
import { mockFetch } from "./test-utils";
```

with:

```ts
import { api, ApiError, documentUrl } from "./api";
import { complianceFile, mockFetch } from "./test-utils";
```

In `apps/web-hydra/src/api.test.ts`, replace:

```ts
function vi_stubText(status: number, text: string) {
```

with:

```ts
describe("documents", () => {
  it("uploads the file itself, with its name percent-encoded in a header", async () => {
    const fetch = mockFetch({ "POST /bff/api/transactions/d-1/documents": { body: complianceFile() } });
    const file = new File(["%PDF-"], "Überweisung 🏠.pdf", { type: "application/pdf" });
    expect((await api.uploadDocument("d-1", "loan_approval", file)).items).toHaveLength(6);
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe("/bff/api/transactions/d-1/documents?item=loan_approval"); // never the name: URLs end up in logs
    expect(init!.body).toBe(file);
    const headers = new Headers(init!.headers);
    expect(headers.get("Content-Type")).toBe("application/pdf");
    expect(headers.get("X-File-Name")).toBe("%C3%9Cberweisung%20%F0%9F%8F%A0.pdf");
  });

  it("links to a version's content", () => {
    expect(documentUrl("d-1", "doc-1")).toBe("/bff/api/transactions/d-1/documents/doc-1/content");
  });

  it("lists the reviewer's files by state, or all of them", async () => {
    const fetch = mockFetch({ "GET /bff/api/compliance/files": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } } });
    await api.complianceFiles({ state: "needs_review", page: 2 });
    await api.complianceFiles({});
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      "/bff/api/compliance/files?state=needs_review&page=2&pageSize=20",
      "/bff/api/compliance/files?page=1&pageSize=20",
    ]);
  });
});

function vi_stubText(status: number, text: string) {
```

In `apps/web-hydra/src/components/ActivitySection.test.tsx`, replace:

```tsx
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
```

with:

```tsx
import userEvent from "@testing-library/user-event";
import { AUDIT_ACTIONS } from "@brokerflow/api-contracts";
import { describe, expect, it } from "vitest";
import type { AuditEntry } from "../api";
import { actionLabel } from "../audit-format";
```

In `apps/web-hydra/src/components/ActivitySection.test.tsx`, replace:

```tsx
  it("shows refused and failed events with their outcome in words", async () => {
```

with:

```tsx
  it("reads the document events as sentences", async () => {
    const item = { item: "Purchase agreement", version: "2" };
    const events: [Partial<AuditEntry>, string][] = [
      [{ action: "document.upload", details: { ...item, sha256: "abc" } }, "uploaded Purchase agreement (version 2)"],
      [{ action: "checklist.generate", details: {} }, "generated the checklist"],
      [{ action: "signature.request", details: { ...item, signers: "3" } }, "requested signatures on Purchase agreement (version 2)"],
      [{ action: "signature.record", details: { ...item, signer: "Alex Buyer" } }, "recorded a signature on Purchase agreement (version 2) · Signer: Alex Buyer"],
      [{ action: "document.accept", details: item }, "accepted Purchase agreement (version 2)"],
      [{ action: "document.reject", details: { ...item, reason: "Blurred" } }, "rejected Purchase agreement (version 2) · Reason: Blurred"],
      [{ action: "checklist.approve", details: {} }, "approved the compliance file"],
      // Recorded by the gateway, which knows only the ids.
      [{ action: "document.accept", outcome: "failure", details: { documentId: "doc-1", status: "409" } }, "tried to accept a document"],
      [{ action: "compliance.review", outcome: "denied", details: {} }, "tried to review the documents"],
    ];
    mockFetch({ [ACTIVITY]: page(events.map(([over], i) => auditEntry({ eventId: `e-${i}`, ...over }))) });
    renderAt(<ActivitySection transactionId="d-1" />);
    const rows = within(await screen.findByRole("list", { name: "Activity" })).getAllByRole("listitem");
    events.forEach(([, sentence], i) => expect(rows[i]).toHaveTextContent(`Casey Coordinator ${sentence}`));
  });

  it("has a label for every action the Audit log can filter by", () => {
    expect(AUDIT_ACTIONS.filter((action) => actionLabel(action) === action)).toEqual([]);
  });

  it("shows refused and failed events with their outcome in words", async () => {
```

- [ ] **Step 3: Run them to see them fail**

Run: `npm exec -w @brokerflow/web-hydra -- vitest run src/api.test.ts src/components/ActivitySection.test.tsx`
Expected: FAIL: `documentUrl` is not exported, and the document events show their raw action names.

- [ ] **Step 4: Add the calls**

In `apps/web-hydra/src/api.ts`, replace:

```ts
  AuditPage,
  CreateFromOfferRequest,
  CreateTransactionInput,
  FieldError,
  LicenseInput,
  Listing,
  ListingPage,
  LoginResponse,
```

with:

```ts
  AuditPage,
  ChecklistItem,
  ChecklistItemType,
  ComplianceFile,
  ComplianceFilePage,
  ComplianceFileSummary,
  CreateFromOfferRequest,
  CreateTransactionInput,
  DocumentSigner,
  DocumentVersion,
  FieldError,
  LicenseInput,
  Listing,
  ListingPage,
  LoginResponse,
```

In `apps/web-hydra/src/api.ts`, replace:

```ts
  RegisterPropertyRequest,
  Scope,
  SessionView,
  SystemHealth,
  Transaction,
  TransactionPage,
  TransactionStats,
  TransactionStatus,
  User,
} from "@brokerflow/api-contracts";
```

with:

```ts
  RegisterPropertyRequest,
  ReviewDocumentRequest,
  Scope,
  SessionView,
  SystemHealth,
  Transaction,
  TransactionPage,
  TransactionStats,
  TransactionStatus,
  User,
} from "@brokerflow/api-contracts";
```

In `apps/web-hydra/src/api.ts`, replace:

```ts
  AuditPage,
  CreateFromOfferRequest,
  CreateTransactionInput,
  FieldError,
  LicenseInput,
  Listing,
  ListingPage,
  Milestone,
```

with:

```ts
  AuditPage,
  ChecklistItem,
  ChecklistItemType,
  ComplianceFile,
  ComplianceFilePage,
  ComplianceFileSummary,
  CreateFromOfferRequest,
  CreateTransactionInput,
  DocumentSigner,
  DocumentVersion,
  FieldError,
  LicenseInput,
  Listing,
  ListingPage,
  Milestone,
```

In `apps/web-hydra/src/api.ts`, replace:

```ts
interface RequestOptions {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
}
```

with:

```ts
interface RequestOptions {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, in place of a JSON body. Its name travels in a header: URLs end up in logs. */
  file?: File;
  idempotencyKey?: string;
}
```

In `apps/web-hydra/src/api.ts`, replace:

```ts
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    credentials: "same-origin",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
```

with:

```ts
  if (options.file) {
    headers["Content-Type"] = options.file.type;
    headers["X-File-Name"] = encodeURIComponent(options.file.name);
  }
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const res = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    credentials: "same-origin",
    body: options.file ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  });
```

In `apps/web-hydra/src/api.ts`, replace:

```ts
const enc = encodeURIComponent;
```

with:

```ts
const enc = encodeURIComponent;

const documentsPath = (transactionId: string) => `/bff/api/transactions/${enc(transactionId)}/documents`;

/** Opens one version in the browser. */
export const documentUrl = (transactionId: string, documentId: string) => `${documentsPath(transactionId)}/${enc(documentId)}/content`;
```

In `apps/web-hydra/src/api.ts`, replace:

```ts
    request<Transaction>("/bff/api/transactions/from-offer", { method: "POST", body, idempotencyKey }),
};
```

with:

```ts
    request<Transaction>("/bff/api/transactions/from-offer", { method: "POST", body, idempotencyKey }),
  complianceFile: (transactionId: string) => request<ComplianceFile>(documentsPath(transactionId)),
  uploadDocument: (transactionId: string, item: ChecklistItemType, file: File) =>
    request<ComplianceFile>(`${documentsPath(transactionId)}?item=${item}`, { method: "POST", file }),
  generateChecklist: (transactionId: string) =>
    request<ComplianceFile>(`/bff/api/transactions/${enc(transactionId)}/checklist`, { method: "POST", body: {} }),
  sendForSignature: (transactionId: string, documentId: string) =>
    request<ComplianceFile>(`${documentsPath(transactionId)}/${enc(documentId)}/signatures`, { method: "POST", body: {} }),
  recordSignature: (transactionId: string, signerId: string) =>
    request<ComplianceFile>(`/bff/api/transactions/${enc(transactionId)}/signers/${enc(signerId)}/sign`, { method: "POST", body: {} }),
  reviewDocument: (transactionId: string, documentId: string, body: ReviewDocumentRequest) =>
    request<ComplianceFile>(`${documentsPath(transactionId)}/${enc(documentId)}/review`, { method: "POST", body }),
  approveFile: (transactionId: string) =>
    request<ComplianceFile>(`/bff/api/transactions/${enc(transactionId)}/checklist/approve`, { method: "POST", body: {} }),
  complianceFiles: ({ state, page = 1 }: { state?: string; page?: number }) => {
    const params = new URLSearchParams(state ? { state } : {});
    params.set("page", String(page));
    params.set("pageSize", "20");
    return request<ComplianceFilePage>(`/bff/api/compliance/files?${params}`);
  },
};
```

- [ ] **Step 5: Add the words**

In `apps/web-hydra/src/format.ts`, replace:

```ts
export const PROPERTY_TYPES: Record<string, string> = {
```

with:

```ts
/** A compliance file's state, in the order the reviewer works through them. */
export const FILE_STATES: Record<string, string> = {
  needs_review: "Needs review",
  waiting: "Waiting on others",
  ready_to_approve: "Ready to approve",
  approved: "Approved",
};
export const PROPERTY_TYPES: Record<string, string> = {
```

In `apps/web-hydra/src/components/StatusChip.tsx`, replace:

```tsx
import { BlockIcon, CheckIcon, ClockIcon, DotIcon, PencilIcon } from "./icons";
```

with:

```tsx
import { FILE_STATES } from "../format";
import { AlertIcon, BlockIcon, CheckIcon, ClockIcon, DotIcon, PencilIcon } from "./icons";
```

In `apps/web-hydra/src/components/StatusChip.tsx`, replace:

```tsx
  rejected: { label: "Rejected", kind: "down", icon: <BlockIcon size={14} /> },
};

/** An agent, license, listing or offer status as an icon and a word, never colour alone. */
```

with:

```tsx
  rejected: { label: "Rejected", kind: "down", icon: <BlockIcon size={14} /> },
  missing: { label: "Missing", kind: "cancelled", icon: <AlertIcon size={14} /> },
  awaiting_signatures: { label: "Awaiting signatures", kind: "degraded", icon: <PencilIcon size={14} /> },
  ready_for_review: { label: "Ready for review", kind: "active", icon: <DotIcon size={14} /> },
  needs_review: { label: FILE_STATES.needs_review!, kind: "active", icon: <DotIcon size={14} /> },
  waiting: { label: FILE_STATES.waiting!, kind: "degraded", icon: <ClockIcon size={14} /> },
  ready_to_approve: { label: FILE_STATES.ready_to_approve!, kind: "active", icon: <CheckIcon size={14} /> },
  approved: { label: FILE_STATES.approved!, kind: "ok", icon: <CheckIcon size={14} /> },
};

/** A status of an agent, license, listing, offer, checklist item or compliance file: an icon and a word, never colour alone. */
```

In `apps/web-hydra/src/audit-format.tsx`, replace:

```tsx
  "listing.write": { label: "Listing changed", done: "changed a listing", attempt: "tried to change a listing" },
};
```

with:

```tsx
  "listing.write": { label: "Listing changed", done: "changed a listing", attempt: "tried to change a listing" },
  "document.upload": { label: "Document uploaded", done: "uploaded", attempt: "tried to upload" },
  "checklist.generate": { label: "Checklist generated", done: "generated the checklist", attempt: "tried to generate the checklist" },
  "signature.request": { label: "Signatures requested", done: "requested signatures on", attempt: "tried to request signatures on" },
  "signature.record": { label: "Signature recorded", done: "recorded a signature on", attempt: "tried to record a signature on" },
  "document.accept": { label: "Document accepted", done: "accepted", attempt: "tried to accept" },
  "document.reject": { label: "Document rejected", done: "rejected", attempt: "tried to reject" },
  "checklist.approve": { label: "Compliance file approved", done: "approved the compliance file", attempt: "tried to approve the compliance file" },
  "checklist.manage": { label: "Checklist changed", done: "changed the checklist", attempt: "tried to change the checklist" },
  "compliance.review": { label: "Documents reviewed", done: "reviewed the documents", attempt: "tried to review the documents" },
};

/** Each detail an Activity row adds after its sentence. */
const EXTRAS = [
  ["evidence", "Evidence"],
  ["signer", "Signer"],
  ["reason", "Reason"],
] as const;
```

In `apps/web-hydra/src/audit-format.tsx`, replace:

```tsx
/** One Activity row: "Casey Coordinator completed Home inspection · Evidence: …". */
export function ActivitySentence({ entry }: { entry: AuditEntry }) {
  const phrase = ACTIONS[entry.action];
  const verb = phrase ? (entry.outcome === "success" ? phrase.done : phrase.attempt) : entry.action;
  let object: ReactNode = null;
  if (entry.action === "milestone.complete") object = <strong className="font-semibold">{entry.details.milestone ?? "a milestone"}</strong>;
  else if (entry.action.startsWith("transaction.")) object = "this transaction";
```

with:

```tsx
/** What a row's action was done to; nothing when the verb already says it. */
function objectOf({ action, details }: AuditEntry): ReactNode {
  if (action.startsWith("transaction.")) return "this transaction";
  if (action === "milestone.complete") return <strong className="font-semibold">{details.milestone ?? "a milestone"}</strong>;
  if (!action.startsWith("document.") && !action.startsWith("signature.")) return null;
  // A failure was recorded by the gateway, which may know only the document's id.
  if (!details.item) return "a document";
  return (
    <>
      <strong className="font-semibold">{details.item}</strong>
      {details.version && ` (version ${details.version})`}
    </>
  );
}

/** One Activity row: "Casey Coordinator completed Home inspection · Evidence: …". */
export function ActivitySentence({ entry }: { entry: AuditEntry }) {
  const phrase = ACTIONS[entry.action];
  const verb = phrase ? (entry.outcome === "success" ? phrase.done : phrase.attempt) : entry.action;
  const object = objectOf(entry);
```

In `apps/web-hydra/src/audit-format.tsx`, replace:

```tsx
      {entry.details.evidence && <span className="text-muted"> · Evidence: {entry.details.evidence}</span>}
```

with:

```tsx
      {EXTRAS.map(
        ([key, label]) =>
          entry.details[key] && (
            <span key={key} className="text-muted">
              {` · ${label}: ${entry.details[key]}`}
            </span>
          ),
      )}
```

- [ ] **Step 6: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web): calls, labels and Activity sentences for documents and reviews" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Documents & compliance on the transaction page

**Files:**
- Create: `apps/web-hydra/src/useComplianceFile.ts`, `apps/web-hydra/src/components/{DocumentsSection,DocumentItem,ReviewActions,ApproveFile}.tsx`
- Modify: `apps/web-hydra/src/pages/TransactionPage.tsx`, `apps/web-hydra/src/test-setup.ts`
- Test: `apps/web-hydra/src/components/DocumentsSection.test.tsx`, `apps/web-hydra/src/pages/TransactionPage.test.tsx`

**Interfaces:**
- Consumes: the calls, chips and test builders of Task 10; `useLoad`; `ReasonForm`.
- Produces: `<DocumentsSection transactionId active onChanged />`, with `id="documents"` for links. Every row is an `li` named by its item's title.

- [ ] **Step 1: Write the failing tests**

In `apps/web-hydra/src/test-setup.ts`, replace:

```ts
afterEach(() => {
```

with:

```ts
Element.prototype.scrollIntoView ??= () => undefined;

afterEach(() => {
```

Create `apps/web-hydra/src/components/DocumentsSection.test.tsx`:

```tsx
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { describe, expect, it, vi } from "vitest";
import type { ComplianceFile, User } from "../api";
import {
  admin,
  agent,
  checklistItem,
  compliance,
  complianceFile,
  coordinator,
  documentVersion,
  finance,
  mockFetch,
  renderAt,
  signIn,
  type MockResponse,
} from "../test-utils";
import { DocumentsSection } from "./DocumentsSection";

const FILE = "GET /bff/api/transactions/d-1/documents";
const UPLOAD = "POST /bff/api/transactions/d-1/documents";
const REVIEW = "POST /bff/api/transactions/d-1/documents/doc-1/review";
const pdf = (name = "loan.pdf") => new File(["%PDF-"], name, { type: "application/pdf" });
const conflict = (message: string): MockResponse => ({ status: 409, body: { error: { code: "conflict", message } } });

function renderSection(user: User, { active = true, path = "/transactions/d-1", onChanged = () => undefined } = {}) {
  signIn(user);
  return renderAt(<DocumentsSection transactionId="d-1" active={active} onChanged={onChanged} />, path);
}

const row = (title: string) => screen.findByRole("listitem", { name: title });
const fileInput = (item: HTMLElement) => item.querySelector<HTMLInputElement>("input[type=file]")!;
const buttons = () => screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);

/** The purchase agreement, sent: Alex has signed and Sam has not. */
const halfSigned = checklistItem("purchase_agreement", {
  status: "awaiting_signatures",
  versions: [
    documentVersion({
      sentForSignatureAt: "2027-01-07T09:00:00.000Z",
      signers: [
        { id: "s-1", role: "buyer", name: "Alex Buyer", signedAt: "2027-01-08T10:00:00.000Z", recordedBy: "u-coordinator" },
        { id: "s-2", role: "seller", name: "Sam Seller" },
      ],
    }),
  ],
});
const ready = checklistItem("loan_approval", { status: "ready_for_review", versions: [documentVersion()] });

describe("before the checklist is generated", () => {
  const file = complianceFile({ state: undefined }, [ready]);

  it("shows what is uploaded, without statuses", async () => {
    mockFetch({ [FILE]: { body: file } });
    renderSection(finance);
    const loan = await row("Loan approval");
    expect(loan).toHaveTextContent("Version 1 · deal.pdf · Casey Coordinator, Jan 6, 2027");
    expect(within(loan).queryByText("Ready for review")).not.toBeInTheDocument();
    expect(await row("Appraisal report")).toHaveTextContent("Nothing uploaded yet.");
    expect(screen.getByText("The checklist hasn't been generated yet.")).toBeInTheDocument();
    expect(buttons()).toEqual([]);
  });

  it("the coordinator generates it", async () => {
    const onChanged = vi.fn();
    mockFetch({ [FILE]: { body: file }, "POST /bff/api/transactions/d-1/checklist": { body: complianceFile({ state: "needs_review" }, [ready]) } });
    renderSection(coordinator, { onChanged });
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    expect(await screen.findByText("Needs review")).toBeInTheDocument();
    expect(within(await row("Loan approval")).getByText("Ready for review")).toBeInTheDocument();
    expect(screen.getByText("Checklist generated")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate checklist" })).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("says why generating failed", async () => {
    mockFetch({ [FILE]: { body: file }, "POST /bff/api/transactions/d-1/checklist": { status: 503, body: { error: { code: "service_unavailable", message: "Can't reach transaction-go right now. Try again." } } } });
    renderSection(coordinator);
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach transaction-go right now. Try again.");
  });
});

describe("uploading", () => {
  it("sends the chosen file, and says so while it does", async () => {
    let answer!: (response: MockResponse) => void;
    const fetch = mockFetch({ [FILE]: { body: complianceFile() }, [UPLOAD]: () => new Promise((resolve) => (answer = resolve)) });
    const onChanged = vi.fn();
    renderSection(agent, { onChanged });
    const loan = await row("Loan approval");
    const file = pdf();
    await userEvent.upload(fileInput(loan), file);

    expect(await within(loan).findByText("Sending loan.pdf…")).toBeInTheDocument();
    for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(String(url)).toBe("/bff/api/transactions/d-1/documents?item=loan_approval");
    expect(init!.body).toBe(file);
    expect(onChanged).not.toHaveBeenCalled();

    answer({ body: complianceFile({}, [ready]) });
    expect(await within(loan).findByRole("button", { name: "Upload new version of Loan approval" })).toBeEnabled();
    expect(screen.getByText("Loan approval uploaded")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a file over 10 MB", new File([new Uint8Array(MAX_DOCUMENT_BYTES + 1)], "big.pdf", { type: "application/pdf" }), FILE_TOO_LARGE],
    ["another type of file", new File(["hello"], "notes.txt", { type: "text/plain" }), WRONG_FILE_TYPE],
  ])("refuses %s without sending it", async (_name, file, message) => {
    const fetch = mockFetch({ [FILE]: { body: complianceFile() } });
    renderSection(coordinator);
    const loan = await row("Loan approval");
    await userEvent.setup({ applyAccept: false }).upload(fileInput(loan), file);
    expect(await within(loan).findByRole("alert")).toHaveTextContent(message);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows earlier versions on request, each with its own link and its rejection", async () => {
    const versions = [
      documentVersion({ id: "doc-2", version: 2, fileName: "fixed.pdf" }),
      documentVersion({ review: { decision: "rejected", reason: "Blurred", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" } }),
    ];
    mockFetch({ [FILE]: { body: complianceFile({}, [checklistItem("loan_approval", { status: "ready_for_review", versions })]) } });
    renderSection(finance);
    const loan = await row("Loan approval");
    const open = within(loan).getByRole("link", { name: "Open Loan approval, version 2" });
    expect(open).toHaveAttribute("href", "/bff/api/transactions/d-1/documents/doc-2/content");
    expect(open).toHaveAttribute("target", "_blank");
    const earlier = within(loan).getByText("Earlier versions (1)").closest("details")!;
    expect(earlier).not.toHaveAttribute("open");
    expect(earlier).toHaveTextContent("Version 1 · deal.pdf · Casey Coordinator, Jan 6, 2027 · Rejected: Blurred");
    expect(earlier.querySelector("a")).toHaveAttribute("href", "/bff/api/transactions/d-1/documents/doc-1/content");
  });
});

describe("signing", () => {
  it("sends a document to its signers, then records each signature", async () => {
    const unsent = checklistItem("purchase_agreement", { status: "awaiting_signatures", versions: [documentVersion()] });
    const signed = checklistItem("purchase_agreement", {
      status: "ready_for_review",
      versions: [{ ...halfSigned.versions[0]!, signers: halfSigned.versions[0]!.signers.map((s) => ({ ...s, signedAt: "2027-01-09T10:00:00.000Z" })) }],
    });
    mockFetch({
      [FILE]: { body: complianceFile({}, [unsent, ready]) },
      "POST /bff/api/transactions/d-1/documents/doc-1/signatures": { body: complianceFile({}, [halfSigned, ready]) },
      "POST /bff/api/transactions/d-1/signers/s-2/sign": { body: complianceFile({ state: "needs_review" }, [signed, ready]) },
    });
    renderSection(coordinator);
    const agreement = await row("Purchase agreement");
    expect(agreement).toHaveTextContent("Needs signatures from the buyers and sellers.");
    // Nobody signs a loan approval.
    expect(within(await row("Loan approval")).queryByRole("button", { name: /signature/ })).not.toBeInTheDocument();

    await userEvent.click(within(agreement).getByRole("button", { name: "Send for signature: Purchase agreement" }));
    const signers = await within(agreement).findByRole("list", { name: "Signers of Purchase agreement" });
    expect(signers).toHaveTextContent("Alex Buyer (Buyer)Signed Jan 8, 2027");
    expect(signers).toHaveTextContent("Sam Seller (Seller)Waiting");
    expect(within(agreement).queryByRole("button", { name: /Send for signature/ })).not.toBeInTheDocument();

    await userEvent.click(within(signers).getByRole("button", { name: "Record signature of Sam Seller on Purchase agreement" }));
    expect(await within(agreement).findByText("Ready for review")).toBeInTheDocument();
    expect(screen.getByText("Sam Seller's signature recorded")).toBeInTheDocument();
    expect(within(agreement).queryByRole("button", { name: /Record signature/ })).not.toBeInTheDocument();
  });
});

describe("reviewing", () => {
  it("accepting waits for every signature; rejecting doesn't", async () => {
    mockFetch({ [FILE]: { body: complianceFile({}, [halfSigned]) } });
    renderSection(compliance);
    const agreement = within(await row("Purchase agreement"));
    expect(agreement.getByRole("button", { name: "Accept Purchase agreement" })).toBeDisabled();
    expect(agreement.getByRole("button", { name: "Accept Purchase agreement" })).toHaveAccessibleDescription("It can be accepted once everyone has signed.");
    expect(agreement.getByRole("button", { name: "Reject Purchase agreement" })).toBeEnabled();
    // There is nothing to review on an item without a document.
    expect(within(await row("Appraisal report")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks why when rejecting, and then offers only the other decision", async () => {
    const review = { decision: "rejected" as const, reason: "Blurred", reviewerId: "u-compliance", decidedAt: "2027-01-07T11:00:00.000Z" };
    const rejected = checklistItem("loan_approval", { status: "rejected", versions: [documentVersion({ review })] });
    const accepted = checklistItem("loan_approval", { status: "accepted", versions: [documentVersion({ review: { ...review, decision: "accepted", reason: undefined } })] });
    const fetch = mockFetch({
      [FILE]: { body: complianceFile({ state: "needs_review" }, [ready]) },
      [REVIEW]: ({ body }) => ({ body: complianceFile({}, [String(body).includes("rejected") ? rejected : accepted]) }),
    });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Reject Loan approval" }));
    await userEvent.type(loan.getByLabelText("Reason for rejecting"), "Blurred");
    await userEvent.click(loan.getByRole("button", { name: "Reject Loan approval" }));
    expect(await loan.findByText("Rejected by Morgan Compliance: Blurred")).toBeInTheDocument();
    expect(JSON.parse(String(fetch.mock.calls.at(-1)![1]!.body))).toEqual({ decision: "rejected", reason: "Blurred" });
    expect(loan.queryByLabelText("Reason for rejecting")).not.toBeInTheDocument();
    expect(loan.queryByRole("button", { name: /^Reject/ })).not.toBeInTheDocument();

    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    expect(await loan.findByText("Accepted")).toBeInTheDocument();
    expect(loan.queryByRole("button", { name: /^Accept/ })).not.toBeInTheDocument();
    expect(loan.getByRole("button", { name: "Reject Loan approval" })).toBeInTheDocument();
  });

  it("shows the new version when the old one was replaced meanwhile", async () => {
    const message = "A newer version was uploaded. Review that one.";
    const replaced = checklistItem("loan_approval", { status: "ready_for_review", versions: [documentVersion({ id: "doc-2", version: 2, fileName: "fixed.pdf" }), documentVersion()] });
    let loads = 0;
    mockFetch({ [FILE]: () => ({ body: complianceFile({ state: "needs_review" }, [loads++ === 0 ? ready : replaced]) }), [REVIEW]: conflict(message) });
    renderSection(compliance);
    const loan = within(await row("Loan approval"));
    await userEvent.click(loan.getByRole("button", { name: "Accept Loan approval" }));
    expect(await loan.findByRole("alert")).toHaveTextContent(message);
    expect(await loan.findByText(/fixed\.pdf/)).toBeInTheDocument();
  });
});

describe("approving the file", () => {
  const reviewed = complianceFile({ state: "ready_to_approve" }, [ready]);
  const approved: ComplianceFile = { ...reviewed, state: "approved", approvedBy: "u-compliance", approvedAt: "2027-01-10T10:00:00.000Z" };

  it("asks first, because it is final; then the actions are gone and the documents stay open to read", async () => {
    const fetch = mockFetch({ [FILE]: { body: reviewed }, "POST /bff/api/transactions/d-1/checklist/approve": { body: approved } });
    renderSection(compliance);
    await userEvent.click(await screen.findByRole("button", { name: "Approve file" }));
    expect(screen.getByText("Approval is final: nobody can change these documents afterwards.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fetch).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Approve file" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, approve file" }));
    expect(await screen.findByText("Approved by Morgan Compliance on Jan 10, 2027. These documents can't change any more.")).toBeInTheDocument();
    expect(buttons()).toEqual([]);
    expect(screen.getByRole("link", { name: "Open Loan approval, version 1" })).toBeInTheDocument();
  });

  it("is the reviewer's alone", async () => {
    mockFetch({ [FILE]: { body: reviewed } });
    renderSection(coordinator);
    await row("Loan approval");
    expect(screen.queryByRole("button", { name: "Approve file" })).not.toBeInTheDocument();
  });
});

describe("who sees which actions", () => {
  const file = complianceFile({ state: "needs_review" }, [halfSigned, ready]);

  it.each([
    ["the agent uploads", agent, true, [/^Upload/]],
    ["the reviewer reviews", compliance, true, [/^Accept/, /^Reject/]],
    ["admin reads", admin, true, []],
    ["nobody changes a closed transaction", coordinator, false, []],
  ] as const)("%s", async (_name, user, active, allowed) => {
    mockFetch({ [FILE]: { body: file } });
    renderSection(user, { active });
    await row("Loan approval");
    const names = buttons();
    expect(names.length > 0).toBe(allowed.length > 0);
    expect(names.filter((name) => !allowed.some((pattern) => pattern.test(name ?? "")))).toEqual([]);
    for (const pattern of allowed) expect(names.some((name) => pattern.test(name ?? ""))).toBe(true);
  });
});

it("offers Retry while documents aren't available", async () => {
  let down = true;
  mockFetch({ [FILE]: () => (down ? { status: 503, body: { error: { code: "service_unavailable", message: "x" } } } : { body: complianceFile() }) });
  renderSection(finance);
  expect(await screen.findByRole("alert")).toHaveTextContent("Documents aren't available right now.");
  down = false;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await row("Loan approval")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("comes into view when the link asks for it", async () => {
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  mockFetch({ [FILE]: { body: complianceFile() } });
  const { unmount } = renderSection(compliance, { path: "/transactions/d-1#documents" });
  await row("Loan approval");
  await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
  expect((scroll.mock.contexts[0] as Element).id).toBe("documents");
  unmount();
  renderSection(compliance);
  await row("Loan approval");
  expect(scroll).toHaveBeenCalledTimes(1);
});
```

In `apps/web-hydra/src/pages/TransactionPage.test.tsx`, replace:

```tsx
  it("explains conflicts from the service", async () => {
```

with:

```tsx
  it("shows the documents between the milestones and Activity, and reloads Activity straight after a change to them", async () => {
    const fetch = mockFetch({
      "GET /bff/views/transaction/d-1": { body: view },
      ...noActivity,
      "POST /bff/api/transactions/d-1/checklist": { body: complianceFile() },
    });
    renderPage();
    await userEvent.click(await screen.findByRole("button", { name: "Generate checklist" }));
    await screen.findByText("Checklist generated");
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => String(url).includes("/activity"))).toHaveLength(2));
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Milestones",
      "Parties",
      "Documents & compliance",
      "Activity",
    ]);
  });

  it("explains conflicts from the service", async () => {
```

In `apps/web-hydra/src/pages/TransactionPage.test.tsx`, replace:

```tsx
import { coordinator, finance, flags, milestone, mockFetch, renderAt, sampleTransaction, signIn } from "../test-utils";
```

with:

```tsx
import { complianceFile, coordinator, finance, flags, milestone, mockFetch, renderAt, sampleTransaction, signIn } from "../test-utils";
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm exec -w @brokerflow/web-hydra -- vitest run src/components/DocumentsSection.test.tsx src/pages/TransactionPage.test.tsx`
Expected: FAIL: `./DocumentsSection` does not exist, and the page has no "Generate checklist".

- [ ] **Step 3: Write the file's state and its changes**

Create `apps/web-hydra/src/useComplianceFile.ts`:

```ts
import { useState } from "react";
import { api, ApiError, errorMessage, type ChecklistItemType, type ComplianceFile } from "./api";
import { useLoad } from "./useLoad";

/** Something a user does to the file. */
export interface FileChange {
  /** The row that shows its progress and its problem; the top of the section without one. */
  item?: ChecklistItemType;
  /** "Sending loan.pdf…" */
  doing?: string;
  /** "Loan approval uploaded" */
  done: string;
  run: () => Promise<ComplianceFile>;
}

/**
 * A transaction's documents, checklist, signatures and reviews. Every change answers with the whole file, so they run
 * one at a time: an answer can then never replace a newer one.
 */
export function useComplianceFile(transactionId: string, onChanged: () => void) {
  const { data: file, error, loading, reload, replace } = useLoad(transactionId, () => api.complianceFile(transactionId));
  const [running, setRunning] = useState<FileChange>();
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState<{ item?: ChecklistItemType; message: string }>();

  /** Resolves to whether the change was made. */
  async function change(next: FileChange): Promise<boolean> {
    setRunning(next);
    setNotice("");
    setProblem(undefined);
    try {
      replace(await next.run());
      setNotice(next.done);
      onChanged();
      return true;
    } catch (err) {
      setProblem({ item: next.item, message: errorMessage(err) });
      // Somebody else changed the file first: show how it stands now.
      if (err instanceof ApiError && err.status === 409) reload();
      return false;
    } finally {
      setRunning(undefined);
    }
  }

  return { file, error, loading, reload, running, notice, problem, change };
}
```

- [ ] **Step 4: Write the review and approval controls**

Create `apps/web-hydra/src/components/ReviewActions.tsx`:

```tsx
import { CHECKLIST_ITEM_TITLES } from "@brokerflow/api-contracts";
import { useId, useState } from "react";
import { api, type ChecklistItem, type DocumentVersion } from "../api";
import type { FileChange } from "../useComplianceFile";
import { ReasonForm } from "./ReasonForm";
import { Button } from "./ui";

interface ReviewActionsProps {
  transactionId: string;
  item: ChecklistItem;
  /** The item's latest version. */
  document: DocumentVersion;
  busy: boolean;
  onChange: (change: FileChange) => Promise<boolean>;
}

/** Accept and Reject on an item's latest version. Once decided, only the other decision. */
export function ReviewActions({ transactionId, item, document, busy, onChange }: ReviewActionsProps) {
  const id = useId();
  const [rejecting, setRejecting] = useState(false);
  const title = CHECKLIST_ITEM_TITLES[item.type];
  const decision = document.review?.decision;
  const unsigned = item.signedBy.length > 0 && !(document.sentForSignatureAt && document.signers.every((s) => s.signedAt));

  async function reject(reason: string) {
    const run = () => api.reviewDocument(transactionId, document.id, { decision: "rejected", reason });
    if (await onChange({ item: item.type, done: `${title} rejected`, run })) setRejecting(false);
  }

  if (rejecting) {
    return (
      <ReasonForm
        label="Reason for rejecting"
        required
        submitLabel={`Reject ${title}`}
        pending={busy}
        onSubmit={(reason) => void reject(reason)}
        onCancel={() => setRejecting(false)}
      />
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {decision !== "accepted" && (
        <Button
          size="sm"
          variant="primary"
          aria-label={`Accept ${title}`}
          aria-describedby={unsigned ? `${id}-unsigned` : undefined}
          disabled={busy || unsigned}
          onClick={() =>
            void onChange({
              item: item.type,
              done: `${title} accepted`,
              run: () => api.reviewDocument(transactionId, document.id, { decision: "accepted" }),
            })
          }
        >
          Accept
        </Button>
      )}
      {decision !== "rejected" && (
        <Button size="sm" aria-label={`Reject ${title}`} disabled={busy} onClick={() => setRejecting(true)}>
          Reject
        </Button>
      )}
      {decision !== "accepted" && unsigned && (
        <p id={`${id}-unsigned`} className="text-sm text-muted">
          It can be accepted once everyone has signed.
        </p>
      )}
    </div>
  );
}
```

Create `apps/web-hydra/src/components/ApproveFile.tsx`:

```tsx
import { useState } from "react";
import { api } from "../api";
import type { FileChange } from "../useComplianceFile";
import { Button, noticeClass } from "./ui";

interface ApproveFileProps {
  transactionId: string;
  busy: boolean;
  onChange: (change: FileChange) => Promise<boolean>;
}

/** The review's last step. It asks first, because nothing reopens an approved file. */
export function ApproveFile({ transactionId, busy, onChange }: ApproveFileProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className={`${noticeClass("info")} mb-4 flex flex-wrap items-center justify-between gap-3`}>
      <p aria-live="polite">
        {confirming ? "Approval is final: nobody can change these documents afterwards." : "All six items are accepted."}
      </p>
      {confirming ? (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => void onChange({ done: "File approved", run: () => api.approveFile(transactionId) })}
          >
            Yes, approve file
          </Button>
          {/* Focused first, so that pressing Enter twice doesn't approve. */}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)} autoFocus>
            Cancel
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="primary" disabled={busy} onClick={() => setConfirming(true)}>
          Approve file
        </Button>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Write a row**

Create `apps/web-hydra/src/components/DocumentItem.tsx`:

```tsx
import { CHECKLIST_ITEM_TITLES, DOCUMENT_TYPES, FILE_TOO_LARGE, MAX_DOCUMENT_BYTES, WRONG_FILE_TYPE } from "@brokerflow/api-contracts";
import { useRef } from "react";
import { api, documentUrl, type ChecklistItem, type DocumentSigner, type DocumentVersion } from "../api";
import { formatDate, PARTY_ROLES, personName } from "../format";
import type { FileChange } from "../useComplianceFile";
import { CheckIcon, ClockIcon } from "./icons";
import { ReviewActions } from "./ReviewActions";
import { StatusChip } from "./StatusChip";
import { Button, noticeClass } from "./ui";

/** What the signed-in user may do to this file as it stands. */
export interface FileActions {
  upload: boolean;
  manage: boolean;
  review: boolean;
}

interface DocumentItemProps {
  transactionId: string;
  item: ChecklistItem;
  /** Statuses mean nothing until the checklist is generated. */
  generated: boolean;
  may: FileActions;
  /** The change that is running, on any item. */
  running?: FileChange;
  problem?: string;
  onChange: (change: FileChange) => Promise<boolean>;
}

/** Checked again by the gateway and by compliance-node, which looks at the file's first bytes. */
function checkFile(file: File): void {
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error(FILE_TOO_LARGE);
  if (!DOCUMENT_TYPES.includes(file.type)) throw new Error(WRONG_FILE_TYPE);
}

/** One item of the checklist: its latest version, its signers and what can be done next. */
export function DocumentItem({ transactionId, item, generated, may, running, problem, onChange }: DocumentItemProps) {
  const title = CHECKLIST_ITEM_TITLES[item.type];
  const [latest, ...earlier] = item.versions;
  const busy = running !== undefined;
  const review = latest?.review;
  const needsSending = item.signedBy.length > 0 && latest !== undefined && !latest.sentForSignatureAt;

  const upload = (file: File) =>
    onChange({
      item: item.type,
      doing: `Sending ${file.name}…`,
      done: `${title} uploaded`,
      run: async () => {
        checkFile(file);
        return api.uploadDocument(transactionId, item.type, file);
      },
    });

  return (
    <li aria-labelledby={`item-${item.type}`} className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`item-${item.type}`} className="text-[0.9375rem] font-semibold">
              {title}
            </h3>
            {generated && <StatusChip status={item.status} />}
          </div>
          {latest ? <Version transactionId={transactionId} title={title} document={latest} /> : <p className="text-muted">Nothing uploaded yet.</p>}
          {review?.decision === "rejected" && (
            <p className="font-medium text-danger-700">{`Rejected by ${personName(review.reviewerId)}: ${review.reason}`}</p>
          )}
          {item.signedBy.length > 0 && !latest?.sentForSignatureAt && (
            <p className="text-muted">{`Needs signatures from the ${item.signedBy.map((role) => `${role}s`).join(" and ")}.`}</p>
          )}
        </div>
        {/* Hidden when empty: on a phone it would leave a gap of its own. */}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {may.upload && <UploadButton title={title} replaces={latest !== undefined} busy={busy} onFile={(file) => void upload(file)} />}
          {may.manage && generated && needsSending && (
            <Button
              size="sm"
              aria-label={`Send for signature: ${title}`}
              disabled={busy}
              onClick={() =>
                void onChange({ item: item.type, done: `${title} sent for signature`, run: () => api.sendForSignature(transactionId, latest.id) })
              }
            >
              Send for signature
            </Button>
          )}
        </div>
      </div>

      {latest && latest.signers.length > 0 && (
        <ul aria-label={`Signers of ${title}`} className="mt-2 space-y-1 text-sm">
          {latest.signers.map((signer) => (
            <Signer
              key={signer.id}
              signer={signer}
              title={title}
              busy={busy}
              onRecord={
                may.manage
                  ? () =>
                      void onChange({
                        item: item.type,
                        done: `${signer.name}'s signature recorded`,
                        run: () => api.recordSignature(transactionId, signer.id),
                      })
                  : undefined
              }
            />
          ))}
        </ul>
      )}

      {/* Keyed by the version: a reason typed for one is not for the next. */}
      {may.review && generated && latest && (
        <ReviewActions key={latest.id} transactionId={transactionId} item={item} document={latest} busy={busy} onChange={onChange} />
      )}

      {running?.item === item.type && <p className="mt-2 text-sm text-muted">{running.doing ?? "Saving…"}</p>}
      {problem && (
        <p role="alert" className={`${noticeClass("danger")} mt-3`}>
          {problem}
        </p>
      )}

      {earlier.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-medium text-brand-800">{`Earlier versions (${earlier.length})`}</summary>
          <ul className="mt-1.5 space-y-1 pl-4">
            {earlier.map((document) => (
              <li key={document.id}>
                <Version transactionId={transactionId} title={title} document={document} showRejection />
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

interface VersionProps {
  transactionId: string;
  title: string;
  document: DocumentVersion;
  showRejection?: boolean;
}

/** "Version 2 · deal.pdf · Casey Coordinator, Jan 6, 2027 Open" */
function Version({ transactionId, title, document, showRejection = false }: VersionProps) {
  const { version, fileName, uploadedBy, uploadedAt, review } = document;
  const parts = [`Version ${version}`, fileName, `${personName(uploadedBy)}, ${formatDate(uploadedAt)}`];
  if (showRejection && review?.decision === "rejected") parts.push(`Rejected: ${review.reason}`);
  return (
    <p className="text-muted [overflow-wrap:anywhere]">
      {parts.join(" · ")}{" "}
      <a
        href={documentUrl(transactionId, document.id)}
        target="_blank"
        rel="noopener"
        aria-label={`Open ${title}, version ${version}`}
        className="ml-1 font-semibold"
      >
        Open
      </a>
    </p>
  );
}

/** Without onRecord, the user can't record signatures. */
function Signer({ signer, title, busy, onRecord }: { signer: DocumentSigner; title: string; busy: boolean; onRecord?: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>{`${signer.name} (${PARTY_ROLES[signer.role]})`}</span>
      <span className={`inline-flex items-center gap-1 ${signer.signedAt ? "text-success-700" : "text-muted"}`}>
        {signer.signedAt ? <CheckIcon size={14} /> : <ClockIcon size={14} />}
        {signer.signedAt ? `Signed ${formatDate(signer.signedAt)}` : "Waiting"}
      </span>
      {!signer.signedAt && onRecord && (
        <Button size="sm" aria-label={`Record signature of ${signer.name} on ${title}`} disabled={busy} onClick={onRecord}>
          Record signature
        </Button>
      )}
    </li>
  );
}

/** A button that opens the file chooser. The input itself stays hidden: it can't be styled or named as well. */
function UploadButton({ title, replaces, busy, onFile }: { title: string; replaces: boolean; busy: boolean; onFile: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        accept={DOCUMENT_TYPES.join(",")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // so that choosing the same file again counts as a change
          if (file) onFile(file);
        }}
      />
      <Button
        size="sm"
        aria-label={replaces ? `Upload new version of ${title}` : `Upload ${title}`}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {replaces ? "Upload new version" : "Upload"}
      </Button>
    </>
  );
}
```

- [ ] **Step 6: Write the section and add it to the page**

Create `apps/web-hydra/src/components/DocumentsSection.tsx`:

```tsx
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { api } from "../api";
import { formatDate, personName } from "../format";
import { useSession } from "../store/session";
import { useComplianceFile } from "../useComplianceFile";
import { ApproveFile } from "./ApproveFile";
import { DocumentItem, type FileActions } from "./DocumentItem";
import { StatusChip } from "./StatusChip";
import { Button, Card, noticeClass } from "./ui";

interface DocumentsSectionProps {
  transactionId: string;
  /** Only an active transaction's documents can change. */
  active: boolean;
  /** Called after each change. Its audit event is already stored by then. */
  onChanged: () => void;
}

/** A transaction's documents, checklist, signatures and reviews (demo steps 10-13, ADR-011). It loads on its own. */
export function DocumentsSection({ transactionId, active, onChanged }: DocumentsSectionProps) {
  const section = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  const permissions = useSession((s) => s.permissions);
  const { file, error, loading, reload, running, notice, problem, change } = useComplianceFile(transactionId, onChanged);

  const generated = file?.state !== undefined;
  const open = active && file?.state !== "approved";
  const may: FileActions = {
    upload: open && permissions["document:upload"] !== undefined,
    manage: open && permissions["checklist:manage"] !== undefined,
    review: open && permissions["compliance:review"] !== undefined,
  };
  const busy = running !== undefined;

  // The reviewer's list links here. The section has its full height only once it is loaded.
  const shown = file !== undefined;
  useEffect(() => {
    if (shown && hash === "#documents") section.current?.scrollIntoView();
  }, [shown, hash]);

  return (
    <section ref={section} id="documents" aria-labelledby="documents-heading" className="scroll-mt-18 lg:scroll-mt-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 id="documents-heading" className="text-lg font-semibold">
            Documents &amp; compliance
          </h2>
          {file?.state && <StatusChip status={file.state} />}
        </div>

        <p aria-live="polite" className={notice ? `${noticeClass("success")} mb-4` : "sr-only"}>
          {notice}
        </p>
        {problem && !problem.item && (
          <p role="alert" className={`${noticeClass("danger")} mb-4`}>
            {problem.message}
          </p>
        )}
        {error !== undefined && (
          <div role="alert" className={`${noticeClass("danger")} mb-4 flex flex-wrap items-center justify-between gap-3`}>
            <span>Documents aren't available right now.</span>
            <Button size="sm" onClick={reload}>
              Retry
            </Button>
          </div>
        )}
        {!file && loading && <p className="text-sm text-muted">Loading documents…</p>}

        {file?.approvedAt && (
          <p className={`${noticeClass("info")} mb-4`}>
            {`Approved by ${personName(file.approvedBy)} on ${formatDate(file.approvedAt)}. These documents can't change any more.`}
          </p>
        )}
        {file && !generated && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
            <p>The checklist hasn't been generated yet.</p>
            {may.manage && (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => void change({ done: "Checklist generated", run: () => api.generateChecklist(transactionId) })}
              >
                Generate checklist
              </Button>
            )}
          </div>
        )}
        {may.review && file?.state === "ready_to_approve" && <ApproveFile transactionId={transactionId} busy={busy} onChange={change} />}

        {file && (
          <ul aria-label="Checklist" className="divide-y divide-line">
            {file.items.map((item) => (
              <DocumentItem
                key={item.type}
                transactionId={transactionId}
                item={item}
                generated={generated}
                may={may}
                running={running}
                problem={problem?.item === item.type ? problem.message : undefined}
                onChange={change}
              />
            ))}
          </ul>
        )}
      </Card>
    </section>
  );
}
```

In `apps/web-hydra/src/pages/TransactionPage.tsx`, replace:

```tsx
import { ActivitySection } from "../components/ActivitySection";
```

with:

```tsx
import { ActivitySection } from "../components/ActivitySection";
import { DocumentsSection } from "../components/DocumentsSection";
```

In `apps/web-hydra/src/pages/TransactionPage.tsx`, replace:

```tsx
  const [activityKey, setActivityKey] = useState(0);
```

with:

```tsx
  const [activityKey, setActivityKey] = useState(0);
  const reloadActivity = () => setActivityKey((key) => key + 1);
```

In `apps/web-hydra/src/pages/TransactionPage.tsx`, replace:

```tsx
      reloadTimer.current = setTimeout(() => setActivityKey((key) => key + 1), ACTIVITY_RELOAD_MS);
```

with:

```tsx
      reloadTimer.current = setTimeout(reloadActivity, ACTIVITY_RELOAD_MS);
```

In `apps/web-hydra/src/pages/TransactionPage.tsx`, replace:

```tsx
      <div className="mt-5">
        <ActivitySection transactionId={transaction.id} reloadKey={activityKey} />
      </div>
```

with:

```tsx
      <div className="mt-5 space-y-5">
        {/* compliance-node stores a document's audit event with the change itself: no relay to wait for. */}
        <DocumentsSection transactionId={transaction.id} active={transaction.status === "active"} onChanged={reloadActivity} />
        <ActivitySection transactionId={transaction.id} reloadKey={activityKey} />
      </div>
```

- [ ] **Step 7: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web): documents, signatures and reviews on the transaction page" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: The Compliance reviews page

**Files:**
- Create: `apps/web-hydra/src/pages/ComplianceReviewsPage.tsx`
- Modify: `apps/web-hydra/src/App.tsx`, `apps/web-hydra/src/components/{Layout,icons}.tsx`
- Test: `apps/web-hydra/src/pages/ComplianceReviewsPage.test.tsx`, `apps/web-hydra/src/components/Layout.test.tsx`, `apps/web-hydra/src/App.test.tsx`

**Interfaces:**
- Consumes: `api.complianceFiles`, `FILE_STATES`, `StatusChip` (Task 10); the section's `#documents` (Task 11).
- Produces: the page at `/compliance`. Its URL holds `state` (`all` for every state, `needs_review` when absent) and `page`.

- [ ] **Step 1: Write the failing tests**

Create `apps/web-hydra/src/pages/ComplianceReviewsPage.test.tsx`:

```tsx
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ComplianceFileSummary } from "../api";
import { compliance, mockFetch, renderAt, signIn } from "../test-utils";
import { ComplianceReviewsPage } from "./ComplianceReviewsPage";

const FILES = "GET /bff/api/compliance/files";
const summary = (over: Partial<ComplianceFileSummary> = {}): ComplianceFileSummary => ({
  transactionId: "d-1",
  address: "12 Harbour St",
  closingDate: "2027-02-15",
  state: "needs_review",
  readyItems: 2,
  acceptedItems: 3,
  totalItems: 6,
  ...over,
});
const page = (items: ComplianceFileSummary[], total = items.length, pageNo = 1) => ({ body: { items, page: { page: pageNo, pageSize: 20, total } } });

function renderPage(path = "/compliance") {
  signIn(compliance);
  return renderAt(<ComplianceReviewsPage />, path);
}
const lastUrl = (fetch: ReturnType<typeof mockFetch>) => String(fetch.mock.calls.at(-1)![0]);

describe("ComplianceReviewsPage", () => {
  it("lists the files that need review, each linked to its documents", async () => {
    const fetch = mockFetch({ [FILES]: page([summary(), summary({ transactionId: "d-2", address: "7 Oak Ave", state: "waiting", readyItems: 0, acceptedItems: 0 })]) });
    renderPage();
    const link = await screen.findByRole("link", { name: "12 Harbour St" });
    expect(link).toHaveAttribute("href", "/transactions/d-1#documents");
    const row = within(link.closest("tr")!);
    expect(row.getByText("Feb 15, 2027")).toBeInTheDocument();
    expect(row.getByText("Needs review")).toBeInTheDocument();
    expect(row.getByText("2 to review, 3 of 6 accepted")).toBeInTheDocument();
    expect(screen.getByText("0 of 6 accepted")).toBeInTheDocument();
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?state=needs_review&page=1&pageSize=20");
    expect(screen.getByLabelText("State")).toHaveValue("needs_review");
  });

  it("keeps the state filter and the page in the URL", async () => {
    const fetch = mockFetch({ [FILES]: page([summary()], 45) });
    renderPage("/compliance?state=waiting");
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toContain("state=waiting");

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?state=waiting&page=2&pageSize=20");

    await userEvent.selectOptions(screen.getByLabelText("State"), "All");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByRole("link", { name: "12 Harbour St" });
    expect(lastUrl(fetch)).toBe("/bff/api/compliance/files?page=1&pageSize=20");
  });

  it.each([
    ["/compliance", "Nothing needs review right now."],
    ["/compliance?state=approved", "No files are in this state."],
    ["/compliance?state=all", "No checklist has been generated yet."],
  ])("says so when %s is empty", async (path, message) => {
    mockFetch({ [FILES]: page([]) });
    renderPage(path);
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("says when the list can't be loaded", async () => {
    mockFetch({ [FILES]: { status: 503, body: { error: { code: "service_unavailable", message: "A backing service is unavailable" } } } });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the compliance files: A backing service is unavailable");
  });
});
```

In `apps/web-hydra/src/components/Layout.test.tsx`, replace:

```tsx
import { admin, agent, coordinator, finance, flags, officeManager, renderAt, signIn } from "../test-utils";
```

with:

```tsx
import { admin, agent, compliance, coordinator, finance, flags, officeManager, renderAt, signIn } from "../test-utils";
```

In `apps/web-hydra/src/components/Layout.test.tsx`, replace:

```tsx
  it("finance reads only", () => {
```

with:

```tsx
  it("the compliance reviewer gets the review list", () => {
    expect(navLinks(compliance)).toEqual(["Transactions", "Dashboard", "Compliance reviews", "Audit log"]);
  });

  it("finance reads only", () => {
```

In `apps/web-hydra/src/App.test.tsx`, replace:

```tsx
  it("opens the System page for roles with system:health while its flag is on", async () => {
```

with:

```tsx
  it("opens the review list for the reviewer only", async () => {
    mockFetch({
      "GET /bff/session": { body: sessionView(compliance) },
      "GET /bff/api/compliance/files": { body: { items: [], page: { page: 1, pageSize: 20, total: 0 } } },
    });
    const { unmount } = renderApp("/compliance");
    expect(await screen.findByRole("heading", { name: "Compliance reviews" })).toBeInTheDocument();
    unmount();
    mockFetch({ "GET /bff/session": { body: sessionView(coordinator) } });
    renderApp("/compliance");
    expect(await screen.findByText("Your role can't review compliance files.")).toBeInTheDocument();
  });

  it("opens the System page for roles with system:health while its flag is on", async () => {
```

In `apps/web-hydra/src/App.test.tsx`, replace:

```tsx
import { admin, coordinator, finance, flags, mockFetch, sampleTransaction, sessionView } from "./test-utils";
```

with:

```tsx
import { admin, compliance, coordinator, finance, flags, mockFetch, sampleTransaction, sessionView } from "./test-utils";
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm exec -w @brokerflow/web-hydra -- vitest run src/pages/ComplianceReviewsPage.test.tsx src/components/Layout.test.tsx src/App.test.tsx`
Expected: FAIL: `./ComplianceReviewsPage` does not exist, and the navigation has no "Compliance reviews".

- [ ] **Step 3: Write the page**

Create `apps/web-hydra/src/pages/ComplianceReviewsPage.tsx`:

```tsx
import { createColumnHelper, tableFeatures, useTable } from "@tanstack/react-table";
import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, errorMessage, type ComplianceFileSummary } from "../api";
import { Pager } from "../components/Pager";
import { StatusChip } from "../components/StatusChip";
import { Button, Card, inputClass, labelClass, noticeClass, PageHeader } from "../components/ui";
import { FILE_STATES, formatDate } from "../format";
import { useLoad } from "../useLoad";

const features = tableFeatures({});
const column = createColumnHelper<typeof features, ComplianceFileSummary>();
const NO_ROWS: ComplianceFileSummary[] = [];

/** "2 to review, 3 of 6 accepted" */
function progress({ readyItems, acceptedItems, totalItems }: ComplianceFileSummary): string {
  const accepted = `${acceptedItems} of ${totalItems} accepted`;
  return readyItems > 0 ? `${readyItems} to review, ${accepted}` : accepted;
}

const columns = column.columns([
  column.accessor("address", {
    header: "Address",
    cell: ({ row, getValue }) => (
      <Link to={`/transactions/${row.original.transactionId}#documents`} className="font-semibold">
        {getValue()}
      </Link>
    ),
  }),
  column.accessor("closingDate", { header: "Closing", cell: ({ getValue }) => formatDate(getValue()) }),
  column.accessor("state", { header: "State", cell: ({ getValue }) => <StatusChip status={getValue()} /> }),
  column.accessor(progress, { id: "progress", header: "Progress" }),
]);

const th = "px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";

/** The URL names every state but the default, so that /compliance opens on the reviewer's work. */
const DEFAULT_STATE = "needs_review";
const ALL = "all";
const EMPTY: Record<string, string> = {
  [DEFAULT_STATE]: "Nothing needs review right now.",
  [ALL]: "No checklist has been generated yet.",
};

function StateFilter({ initial, onApply }: { initial: string; onApply: (state: string) => void }) {
  const [state, setState] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onApply(state);
  };
  return (
    <form role="search" aria-label="Filter compliance files" onSubmit={submit} className="mb-4 flex flex-wrap items-end gap-3">
      <div className="w-52">
        <label htmlFor="compliance-state" className={labelClass}>
          State
        </label>
        <select id="compliance-state" className={inputClass()} value={state} onChange={(e) => setState(e.target.value)}>
          <option value={ALL}>All</option>
          {Object.entries(FILE_STATES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit">Apply</Button>
    </form>
  );
}

/** Demo step 13: the files whose checklist is generated, soonest closing first. */
export function ComplianceReviewsPage() {
  const [params, setParams] = useSearchParams();
  const state = params.get("state") ?? DEFAULT_STATE;
  const page = Number(params.get("page")) || 1;
  const { data, error, loading } = useLoad(`${state} ${page}`, () => api.complianceFiles({ state: state === ALL ? undefined : state, page }));
  const table = useTable({ features, columns, data: data?.items ?? NO_ROWS });

  function goTo(nextPage: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(nextPage));
    setParams(next);
  }

  return (
    <>
      <PageHeader title="Compliance reviews" description="Transactions with a checklist, soonest closing first." />
      {/* Keyed by the state, so that going back and forward shows the filter in use. */}
      <StateFilter key={state} initial={state} onApply={(next) => setParams({ state: next })} />

      {error !== undefined && (
        <p role="alert" className={`${noticeClass("danger")} mb-4`}>{`Couldn't load the compliance files: ${errorMessage(error)}`}</p>
      )}
      {loading && !data && <p className="text-muted">Loading compliance files…</p>}

      {data && data.items.length === 0 && (
        <div className="rounded-lg border border-dashed border-line bg-white px-6 py-10 text-center text-muted">
          <p>{EMPTY[state] ?? "No files are in this state."}</p>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Card flush>
          <div className="overflow-x-auto" aria-busy={loading}>
            <table className="w-full min-w-[42rem] text-sm">
              <caption className="sr-only">{`Compliance files, soonest closing first, page ${data.page.page}.`}</caption>
              <thead className="border-b border-line bg-canvas">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => (
                      <th key={header.id} scope="col" className={th}>
                        <table.FlexRender header={header} />
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-line">
                {table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-canvas/60">
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-top">
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} loading={loading} onPage={goTo} />
        </Card>
      )}
    </>
  );
}
```

- [ ] **Step 4: Add the route and the link**

In `apps/web-hydra/src/App.tsx`, replace:

```tsx
import { AuditLogPage } from "./pages/AuditLogPage";
```

with:

```tsx
import { AuditLogPage } from "./pages/AuditLogPage";
import { ComplianceReviewsPage } from "./pages/ComplianceReviewsPage";
```

In `apps/web-hydra/src/App.tsx`, replace:

```tsx
        <Route
          path="/audit"
```

with:

```tsx
        <Route
          path="/compliance"
          element={
            <RequirePermission permission="compliance:review" message="Your role can't review compliance files.">
              <ComplianceReviewsPage />
            </RequirePermission>
          }
        />
        <Route
          path="/audit"
```

In `apps/web-hydra/src/components/icons.tsx`, replace:

```tsx
export const ClockIcon = ({ size }: SizedIcon) => (
```

with:

```tsx
export const ReviewIcon = () => (
  <Icon>
    <path d="M9 4H6a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3" />
    <rect x="9" y="3" width="6" height="4" rx="1" />
    <path d="m9 14 2 2 4-4" />
  </Icon>
);

export const ClockIcon = ({ size }: SizedIcon) => (
```

In `apps/web-hydra/src/components/Layout.tsx`, replace:

```tsx
  PulseIcon,
  SignOutIcon,
```

with:

```tsx
  PulseIcon,
  ReviewIcon,
  SignOutIcon,
```

In `apps/web-hydra/src/components/Layout.tsx`, replace:

```tsx
    { to: "/agents", label: "Agents", icon: <UserIcon />, show: can("agent:read") },
```

with:

```tsx
    { to: "/compliance", label: "Compliance reviews", icon: <ReviewIcon />, show: can("compliance:review") },
    { to: "/agents", label: "Agents", icon: <UserIcon />, show: can("agent:read") },
```

- [ ] **Step 5: Run the tests and lint**

Run: `npm test -w @brokerflow/web-hydra && npm run lint -w @brokerflow/web-hydra`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web-hydra/src
git commit -m "feat(web): the reviewer's list of compliance files" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Tests on the running stack

**Files:**
- Create: `tests/integration/src/{documents.test,files}.ts`, `tests/cypress/cypress/e2e/documents-and-review.cy.ts`, `tests/cypress/cypress/support/documents.ts`
- Modify: `tests/integration/src/{client,permissions.test,tracing.test}.ts`

**Interfaces:**
- Consumes: the REST API (Task 8), the web server's routes (Task 9) and the screens (Tasks 11 and 12), on a running stack.
- Produces: `upload(username, transactionId, item, file, options)` and `CallOptions.file` in `client.ts`; `pdf(text)`, `png()`, `jpeg()` in `files.ts`.

**Before you start.** These tests need the new images. The stack is the shared compose project `brokerflow`: `npm run stack:up` from this worktree rebuilds it, replaces the containers that are running now, and migrates their database. **Ask the user before running it.** The migration drops only the three unused tables, so their data stays. Never run `npm run stack:reset` without asking: it deletes their data. The worktree also needs a copy of the main checkout's `.env`. Copy it without printing it, and never commit it (it is git-ignored):

```bash
cp ../../../.env .env
npm run stack:up
```

Expected: every container is healthy.

- [ ] **Step 1: Write the test files**

Create `tests/integration/src/files.ts`:

```ts
// Small valid files for the upload tests.
import { crc32, deflateSync } from "node:zlib";

/** A one-page PDF that says text. Different texts make different files. */
export function pdf(text: string): Buffer {
  const content = `BT /F1 18 Tf 20 40 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let file = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const table = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  const size = objects.length + 1;
  const start = file.length;
  file += `xref\n0 ${size}\n0000000000 65535 f \n${table}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}

/** One white pixel. */
export function png(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const framed = Buffer.alloc(body.length + 8);
    framed.writeUInt32BE(data.length, 0);
    body.copy(framed, 4);
    framed.writeUInt32BE(crc32(body), body.length + 4);
    return framed;
  };
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]); // 1 x 1, 8-bit grey
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from([0, 255]))), chunk("IEND", Buffer.alloc(0))]);
}

/** One white pixel. */
export const jpeg = () =>
  Buffer.from(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAAL" +
      "CAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AR//Z",
    "base64",
  );
```

In `tests/integration/src/client.ts`, replace:

```ts
import type { Agent, AgentPage, CreateTransactionInput, LoginResponse, Role } from "@brokerflow/api-contracts";
```

with:

```ts
import type {
  Agent,
  AgentPage,
  ChecklistItemType,
  ComplianceFile,
  CreateTransactionInput,
  LoginResponse,
  Role,
} from "@brokerflow/api-contracts";
```

In `tests/integration/src/client.ts`, replace:

```ts
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}
```

with:

```ts
  token?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** Sent as it is, in place of a JSON body. */
  file?: { content: Buffer; type: string; name: string };
  headers?: Record<string, string>;
}
```

In `tests/integration/src/client.ts`, replace:

```ts
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${base}${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
```

with:

```ts
  if (options.file) {
    headers["Content-Type"] = options.file.type;
    headers["X-File-Name"] = encodeURIComponent(options.file.name);
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const json = options.body === undefined ? undefined : JSON.stringify(options.body);
  const body = options.file ? new Uint8Array(options.file.content) : json;
  const res = await fetch(`${base}${path}`, { method: options.method ?? (body === undefined ? "GET" : "POST"), headers, body });
```

Append to `tests/integration/src/client.ts`:

```ts
/** Uploads a file to one of the transaction's checklist items. */
export async function upload(
  username: string,
  transactionId: string,
  item: ChecklistItemType,
  content: Buffer,
  { type = "application/pdf", name = `${item}.pdf` } = {},
) {
  return gateway<ComplianceFile>(`/transactions/${transactionId}/documents?item=${item}`, {
    token: await tokenFor(username),
    file: { content, type, name },
  });
}
```

- [ ] **Step 2: Write the integration tests**

Create `tests/integration/src/documents.test.ts`:

```ts
import { beforeAll, describe, expect, it } from "@jest/globals";
import {
  MAX_DOCUMENT_BYTES,
  type AuditEntry,
  type ChecklistItemType,
  type ComplianceFile,
  type ComplianceFilePage,
  type ComplianceFileSummary,
} from "@brokerflow/api-contracts";
import { AGENT_PARTY, create, gateway, newTransaction, tokenFor, upload } from "./client.js";
import { STACK_URL } from "./env.js";
import { jpeg, pdf, png } from "./files.js";

/** A transaction with one buyer, one seller, and Riley as the buyer's agent. */
async function openTransaction(withAgent = true): Promise<string> {
  const base = newTransaction();
  const res = await create("coordinator", withAgent ? { ...base, parties: [...base.parties, AGENT_PARTY] } : base);
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

const post = async (username: string, path: string, body: object = {}) => gateway<ComplianceFile>(path, { token: await tokenFor(username), body });
const get = async <T>(username: string, path: string) => gateway<T>(path, { token: await tokenFor(username) });
const item = (file: ComplianceFile, type: ChecklistItemType) => file.items.find((i) => i.type === type)!;
const latest = (file: ComplianceFile, type: ChecklistItemType) => item(file, type).versions[0]!;

/** The reviewer's row for a transaction, from whichever page it is on. */
async function inReviewList(id: string, state: string): Promise<ComplianceFileSummary | undefined> {
  for (let page = 1; ; page++) {
    const { body } = await get<ComplianceFilePage>("compliance", `/compliance/files?state=${state}&pageSize=100&page=${page}`);
    const found = body.items.find((f) => f.transactionId === id);
    if (found || page * 100 >= body.page.total) return found;
  }
}

describe("demo steps 10-13: upload, generate, sign, review, approve", () => {
  let id: string;
  let file: ComplianceFile;
  const review = async (type: ChecklistItemType, body: object) => {
    const res = await post("compliance", `/transactions/${id}/documents/${latest(file, type).id}/review`, body);
    if (res.status === 200) file = res.body;
    return res;
  };

  beforeAll(async () => {
    id = await openTransaction();
  });

  it("the agent and the coordinator upload the six documents, before and after the checklist", async () => {
    const before = await get<ComplianceFile>("finance", `/transactions/${id}/documents`);
    expect(before.status).toBe(200);
    expect(before.body.items.map((i) => i.status)).toEqual(Array(6).fill("missing"));
    expect(before.body).not.toHaveProperty("state");

    expect((await upload("agent", id, "purchase_agreement", pdf("Purchase agreement"))).status).toBe(200);
    expect((await upload("agent", id, "seller_disclosure", pdf("Seller's disclosure"))).status).toBe(200);
    expect((await post("coordinator", `/transactions/${id}/checklist`)).status).toBe(200);
    await upload("coordinator", id, "inspection_report", png(), { type: "image/png", name: "inspection.png" });
    await upload("coordinator", id, "appraisal_report", jpeg(), { type: "image/jpeg", name: "appraisal.jpg" });
    await upload("coordinator", id, "loan_approval", pdf("Loan approval"));
    const res = await upload("coordinator", id, "closing_disclosure", pdf("Closing disclosure"), { name: "Überweisung 🏠.pdf" });
    file = res.body;

    expect(latest(file, "purchase_agreement")).toMatchObject({ version: 1, uploadedBy: "u-agent", contentType: "application/pdf" });
    expect(latest(file, "inspection_report").contentType).toBe("image/png");
    expect(latest(file, "appraisal_report").contentType).toBe("image/jpeg");
    expect(latest(file, "closing_disclosure").fileName).toBe("Überweisung 🏠.pdf");
    expect(file.items.map((i) => i.status)).toEqual([
      "awaiting_signatures",
      "awaiting_signatures",
      "ready_for_review",
      "ready_for_review",
      "ready_for_review",
      "awaiting_signatures",
    ]);
  });

  it("the coordinator sends three items and records every signature", async () => {
    expect((await review("purchase_agreement", { decision: "accepted" })).body).toMatchObject({ error: { message: "Waiting for 2 more signatures." } });

    for (const type of ["purchase_agreement", "seller_disclosure", "closing_disclosure"] as const) {
      file = (await post("coordinator", `/transactions/${id}/documents/${latest(file, type).id}/signatures`)).body;
      for (const signer of latest(file, type).signers) {
        file = (await post("coordinator", `/transactions/${id}/signers/${signer.id}/sign`)).body;
      }
      expect(item(file, type).status).toBe("ready_for_review");
    }
    expect(latest(file, "purchase_agreement").signers.map((s) => [s.role, s.name])).toEqual([
      ["buyer", "Ivy Buyer"],
      ["seller", "Sid Seller"],
    ]);
    expect(latest(file, "closing_disclosure").signers.map((s) => s.name)).toEqual(["Ivy Buyer"]);
  });

  it("the reviewer finds the file, rejects one document, and accepts its corrected version and the rest", async () => {
    expect(await inReviewList(id, "needs_review")).toMatchObject({ readyItems: 6, acceptedItems: 0, totalItems: 6 });

    expect((await review("loan_approval", { decision: "rejected" })).status).toBe(400);
    expect((await review("loan_approval", { decision: "rejected", reason: "Wrong lender" })).status).toBe(200);
    expect(item(file, "loan_approval")).toMatchObject({ status: "rejected", versions: [{ review: { reason: "Wrong lender", reviewerId: "u-compliance" } }] });
    const same = await upload("coordinator", id, "loan_approval", pdf("Loan approval"));
    expect(same.status).toBe(409);
    expect(same.body).toMatchObject({ error: { message: "This is the file that was rejected. Upload a corrected one." } });

    const replaced = latest(file, "loan_approval").id;
    file = (await upload("coordinator", id, "loan_approval", pdf("Loan approval, corrected"))).body;
    expect(item(file, "loan_approval").versions.map((v) => v.version)).toEqual([2, 1]);
    const stale = await post("compliance", `/transactions/${id}/documents/${replaced}/review`, { decision: "accepted" });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: { message: "A newer version was uploaded. Review that one." } });

    for (const { type } of file.items) expect((await review(type, { decision: "accepted" })).status).toBe(200);
    expect(file.state).toBe("ready_to_approve");
  });

  it("approval is final: every change is refused, and the documents still open", async () => {
    const approved = await post("compliance", `/transactions/${id}/checklist/approve`);
    expect(approved.body).toMatchObject({ state: "approved", approvedBy: "u-compliance" });
    expect(await inReviewList(id, "approved")).toMatchObject({ acceptedItems: 6 });

    const refusals = [
      await upload("coordinator", id, "loan_approval", pdf("Too late")),
      await post("coordinator", `/transactions/${id}/documents/${latest(file, "purchase_agreement").id}/signatures`),
      await post("coordinator", `/transactions/${id}/signers/${latest(file, "purchase_agreement").signers[0]!.id}/sign`),
      await review("loan_approval", { decision: "rejected", reason: "Changed my mind" }),
    ];
    for (const res of refusals) {
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ error: { message: "This file is approved, so its documents can't change." } });
    }

    const { id: documentId } = latest(file, "closing_disclosure");
    const opened = await fetch(`${STACK_URL}/api/v3/transactions/${id}/documents/${documentId}/content`, {
      headers: { Authorization: `Bearer ${await tokenFor("admin")}` },
    });
    expect(opened.status).toBe(200);
    expect(Buffer.from(await opened.arrayBuffer()).equals(pdf("Closing disclosure"))).toBe(true);
    expect(opened.headers.get("content-type")).toBe("application/pdf");
    expect(opened.headers.get("content-disposition")).toMatch(/^inline; .*filename\*=UTF-8''%C3%9Cberweisung/);
    expect(opened.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("every step is in the transaction's Activity straight away", async () => {
    const { body } = await get<{ items: AuditEntry[] }>("coordinator", `/transactions/${id}/activity?pageSize=100`);
    const events = body.items.filter((e) => e.source === "compliance-node");
    const count = (action: string) => events.filter((e) => e.action === action).length;
    expect({
      uploads: count("document.upload"),
      generated: count("checklist.generate"),
      requests: count("signature.request"),
      signatures: count("signature.record"),
      accepted: count("document.accept"),
      rejected: count("document.reject"),
      approved: count("checklist.approve"),
    }).toEqual({ uploads: 7, generated: 1, requests: 3, signatures: 5, accepted: 6, rejected: 1, approved: 1 });
    expect(events.find((e) => e.action === "document.reject")!.details).toEqual({ item: "Loan approval", version: "1", reason: "Wrong lender" });
    // File names can hold personal details.
    expect(JSON.stringify(body.items)).not.toContain("Überweisung");
  });
});

describe("what an upload must be", () => {
  let id: string;
  beforeAll(async () => {
    id = await openTransaction();
  });

  it.each([
    ["a renamed text file", Buffer.from("hello"), "application/pdf", 400, "Upload a PDF, PNG or JPEG file."],
    ["an empty file", Buffer.alloc(0), "application/pdf", 400, "The file is empty."],
    ["another type", Buffer.from("hello"), "text/plain", 415, "Upload a PDF, PNG or JPEG file."],
    ["a file over 10 MB", Buffer.alloc(MAX_DOCUMENT_BYTES + 1), "application/pdf", 413, "The file is larger than 10 MB."],
  ])("refuses %s, and adds no version", async (_name, content, type, status, message) => {
    const res = await upload("coordinator", id, "loan_approval", content, { type });
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ error: { message } });
    const file = await get<ComplianceFile>("coordinator", `/transactions/${id}/documents`);
    expect(item(file.body, "loan_approval").versions).toEqual([]);
  });

  it("takes exactly 10 MB, and the same file twice is one version", async () => {
    const content = Buffer.concat([pdf("Big"), Buffer.alloc(MAX_DOCUMENT_BYTES)]).subarray(0, MAX_DOCUMENT_BYTES);
    const first = await upload("coordinator", id, "loan_approval", content);
    expect(first.status).toBe(200);
    expect(latest(first.body, "loan_approval").sizeBytes).toBe(MAX_DOCUMENT_BYTES);
    const again = await upload("coordinator", id, "loan_approval", content, { name: "renamed.pdf" });
    expect(again.status).toBe(200);
    expect(item(again.body, "loan_approval").versions).toHaveLength(1);
  });
});

describe("whose documents", () => {
  it("agents reach only their own transactions' documents", async () => {
    const others = await openTransaction(false);
    const uploaded = await upload("coordinator", others, "loan_approval", pdf("Not Riley's"));
    const documentId = latest(uploaded.body, "loan_approval").id;
    expect((await get("agent", `/transactions/${others}/documents`)).status).toBe(404);
    expect((await get("agent", `/transactions/${others}/documents/${documentId}/content`)).status).toBe(404);
    expect((await upload("agent", others, "appraisal_report", pdf("Mine?"))).status).toBe(404);

    // Nor does a transaction of their own open another one's document.
    const own = await openTransaction();
    expect((await get("agent", `/transactions/${own}/documents/${documentId}/content`)).status).toBe(404);
  });
});
```

In `tests/integration/src/permissions.test.ts`, replace:

```ts
  { method: "GET", path: "/offers/ready-to-open", permission: "transaction:create" },
];
```

with:

```ts
  { method: "GET", path: "/offers/ready-to-open", permission: "transaction:create" },
  { method: "GET", path: `${UNKNOWN}/documents`, permission: "transaction:read" },
  // Past the permission check, JSON is the wrong type for an upload: 415.
  { method: "POST", path: `${UNKNOWN}/documents?item=loan_approval`, permission: "document:upload", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/checklist`, permission: "checklist:manage", body: () => ({}) },
  { method: "POST", path: `${UNKNOWN}/checklist/approve`, permission: "compliance:review", body: () => ({}) },
  { method: "GET", path: "/compliance/files", permission: "compliance:review" },
];
```

In `tests/integration/src/permissions.test.ts`, replace:

```ts
const MATRIX = permissions as Record<string, Record<string, string>>;
```

with:

```ts
const MATRIX = permissions as Record<string, Record<string, string>>;
const UNKNOWN = "/transactions/00000000-0000-0000-0000-000000000000";
```

- [ ] **Step 3: Follow an upload through the stack**

In `tests/integration/src/tracing.test.ts`, replace:

```ts
import { newTransaction } from "./client.js";
import { demoPassword, JAEGER_URL, WEB_URL } from "./env.js";
```

with:

```ts
import { newTransaction } from "./client.js";
import { demoPassword, JAEGER_URL, WEB_URL } from "./env.js";
import { pdf } from "./files.js";
```

In `tests/integration/src/tracing.test.ts`, replace:

```ts
  async fetch(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
    const res = await fetch(`${WEB_URL}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: {
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
```

with:

```ts
  async fetch(path: string, init: { method?: string; body?: unknown; pdf?: Buffer; headers?: Record<string, string> } = {}) {
    const json = init.body === undefined ? undefined : JSON.stringify(init.body);
    const body = init.pdf ? new Uint8Array(init.pdf) : json;
    const res = await fetch(`${WEB_URL}${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": init.pdf ? "application/pdf" : "application/json" }),
        ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...init.headers,
      },
      body,
    });
```

In `tests/integration/src/tracing.test.ts`, replace:

```ts
/** Spans of the traces tagged with this correlation id, once transaction-go's part has arrived. */
async function findTrace(correlationId: string, timeoutMs = 30_000): Promise<FoundSpan[]> {
```

with:

```ts
/** Spans of the traces tagged with this correlation id, once every service's part has arrived. */
async function findTrace(correlationId: string, services: string[], timeoutMs = 30_000): Promise<FoundSpan[]> {
```

In `tests/integration/src/tracing.test.ts`, replace:

```ts
      if (spans.some((s) => s.service === "transaction-go")) return spans;
```

with:

```ts
      if (services.every((service) => spans.some((s) => s.service === service))) return spans;
```

In `tests/integration/src/tracing.test.ts`, replace:

```ts
    const spans = await findTrace(correlationId);
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect([...new Set(spans.map((s) => s.service))]).toEqual(expect.arrayContaining(["web-server", "gateway", "transaction-go"]));
    // The service's database work is part of the same trace.
    const dbSpans = spans.filter((s) => s.service === "transaction-go" && s.attributes.includes("db.system.name"));
    expect(dbSpans.length).toBeGreaterThan(0);
  });
```

with:

```ts
    const services = ["web-server", "gateway", "transaction-go"];
    const spans = await findTrace(correlationId, services);
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect([...new Set(spans.map((s) => s.service))]).toEqual(expect.arrayContaining(services));
    // The service's database work is part of the same trace.
    const dbSpans = spans.filter((s) => s.service === "transaction-go" && s.attributes.includes("db.system.name"));
    expect(dbSpans.length).toBeGreaterThan(0);
  });

  it("follows an upload through compliance-node to transaction-go", async () => {
    const browser = new Browser();
    await browser.fetch("/bff/login", { body: { username: "coordinator", password: demoPassword() } });
    const created = await browser.fetch("/bff/api/transactions", { body: newTransaction(), headers: { "Idempotency-Key": randomUUID() } });

    const correlationId = `it-${randomUUID()}`;
    const uploaded = await browser.fetch(`/bff/api/transactions/${created.body.id}/documents?item=loan_approval`, {
      pdf: pdf(`Traced ${correlationId}`),
      headers: { "X-Correlation-Id": correlationId, "X-File-Name": "secret-name.pdf" },
    });
    expect(uploaded.status).toBe(200);

    const services = ["web-server", "gateway", "compliance-node", "transaction-go"];
    const spans = await findTrace(correlationId, services);
    expect(new Set(spans.map((s) => s.traceId)).size).toBe(1);
    expect([...new Set(spans.map((s) => s.service))]).toEqual(expect.arrayContaining(services));
    expect(spans.some((s) => s.service === "compliance-node" && s.attributes.includes("db.system.name"))).toBe(true);
    expect(JSON.stringify(spans)).not.toContain("secret-name");
  });
```

In `tests/integration/src/tracing.test.ts`, replace:

```ts
  name: string;
  attributes: string[];
}

interface OtlpTraces {
  result?: {
    resourceSpans: {
      resource: { attributes: { key: string; value: { stringValue?: string } }[] };
      scopeSpans: { spans: { traceId: string; name: string; attributes: { key: string }[] }[] }[];
```

with:

```ts
  name: string;
  attributes: string[];
  values: string[];
}

interface OtlpTraces {
  result?: {
    resourceSpans: {
      resource: { attributes: { key: string; value: { stringValue?: string } }[] };
      scopeSpans: { spans: { traceId: string; name: string; attributes: { key: string; value?: { stringValue?: string } }[] }[] }[];
```

In `tests/integration/src/tracing.test.ts`, replace:

```ts
          ss.spans.map((s) => ({ service, traceId: s.traceId, name: s.name, attributes: s.attributes.map((a) => a.key) })),
```

with:

```ts
          ss.spans.map((s) => ({
            service,
            traceId: s.traceId,
            name: s.name,
            attributes: s.attributes.map((a) => a.key),
            values: s.attributes.map((a) => a.value?.stringValue ?? ""),
          })),
```

- [ ] **Step 4: Run the integration tests**

Run: `npm run lint -w @brokerflow/tests-integration && npm run test:integration`
Expected: PASS, the existing suites included.

- [ ] **Step 5: Write the Cypress test**

Create `tests/cypress/cypress/support/documents.ts`:

```ts
/** A file for cy.selectFile. Different texts make different files. */
export function pdfFile(text: string, fileName = "document.pdf") {
  return { contents: Cypress.Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`), fileName, mimeType: "application/pdf" };
}

/** A checklist item's row on the transaction page, by its title. */
export const row = (title: string) => cy.contains("#documents h3", new RegExp(`^${title}$`)).closest("li");

/** Uploads through the row's hidden file input, as its Upload button does. */
export function upload(title: string, text = title) {
  row(title).find("input[type=file]").selectFile(pdfFile(text), { force: true });
  cy.contains("#documents [aria-live]", `${title} uploaded`);
}
```

Create `tests/cypress/cypress/e2e/documents-and-review.cy.ts`:

```ts
import { isoDate } from "../support/dates";
import { apiLogin, apiLogout, switchUser } from "../support/demo";
import { row, upload } from "../support/documents";

const ITEMS = ["Purchase agreement", "Seller's disclosure", "Inspection report", "Appraisal report", "Loan approval", "Closing disclosure"];

// Demo steps 10-13: upload the documents, generate the checklist, complete the signatures, review and approve.
describe("documents and review", () => {
  const address = `${Date.now() % 100000} Review Road`;

  before(() => {
    apiLogin("coordinator");
    cy.request("POST", "/bff/api/transactions", {
      propertyAddress: address,
      office: "Downtown",
      acceptedDate: isoDate(0),
      // Soon, so that it is near the top of the reviewer's list.
      closingDate: isoDate(15),
      parties: [
        { role: "buyer", name: "Alex Buyer", email: "alex@example.com" },
        { role: "seller", name: "Sam Seller" },
      ],
    });
    apiLogout();
  });

  it("takes a transaction's documents from upload to approval", () => {
    cy.login("coordinator");
    cy.contains("a", address).click();
    cy.contains("h1", address);

    // Steps 10 and 11: upload, with the checklist generated half-way.
    for (const title of ITEMS.slice(0, 3)) upload(title);
    cy.contains("The checklist hasn't been generated yet.");
    cy.contains("button", "Generate checklist").click();
    row("Inspection report").should("contain", "Ready for review");
    row("Purchase agreement").should("contain", "Awaiting signatures");
    row("Loan approval").should("contain", "Missing");
    for (const title of ITEMS.slice(3)) upload(title);

    // Step 12: send three items for signature and record every signature.
    const signers: Record<string, string[]> = {
      "Purchase agreement": ["Alex Buyer", "Sam Seller"],
      "Seller's disclosure": ["Sam Seller", "Alex Buyer"],
      "Closing disclosure": ["Alex Buyer"],
    };
    for (const [title, names] of Object.entries(signers)) {
      row(title).contains("button", "Send for signature").click();
      for (const name of names) {
        cy.get(`button[aria-label="Record signature of ${name} on ${title}"]`).click();
        cy.contains("#documents [aria-live]", `${name}'s signature recorded`);
      }
      row(title).should("contain", "Ready for review").and("not.contain", "Waiting");
    }
    cy.get('ol[aria-label="Activity"]').should("contain", "Casey Coordinator requested signatures on Purchase agreement (version 1)");

    // Step 13: the reviewer rejects one document...
    switchUser("compliance");
    cy.get('nav[aria-label="Main"]').contains("a", "Compliance reviews").click();
    cy.contains("h1", "Compliance reviews");
    cy.contains("tr", address).should("contain", "6 to review, 0 of 6 accepted").contains("a", address).click();
    cy.location("hash").should("eq", "#documents");
    row("Loan approval").contains("button", "Reject").click();
    row("Loan approval").contains("label", "Reason for rejecting").parent().find("input").type("Wrong lender");
    row("Loan approval").contains("button", "Reject Loan approval").click();
    row("Loan approval").should("contain", "Rejected by Morgan Compliance: Wrong lender");

    // ...the coordinator uploads a corrected one...
    switchUser("coordinator");
    cy.contains("a", address).click();
    upload("Loan approval", "Loan approval, corrected");
    row("Loan approval").should("contain", "Version 2").and("contain", "Earlier versions (1)");

    // ...and the reviewer accepts all six and approves the file.
    switchUser("compliance");
    cy.contains("a", address).click();
    for (const title of ITEMS) {
      cy.get(`button[aria-label="Accept ${title}"]`).click();
      row(title).should("contain", "Accepted");
    }
    cy.contains("button", "Approve file").click();
    cy.contains("Approval is final");
    cy.contains("button", "Yes, approve file").click();
    cy.contains("#documents", /Approved by Morgan Compliance on .*These documents can't change any more\./);
    cy.get("#documents button").should("not.exist");
    cy.get('ol[aria-label="Activity"]').should("contain", "Morgan Compliance approved the compliance file");

    // The documents still open, and the coordinator can no longer change them.
    cy.get('a[aria-label="Open Loan approval, version 2"]')
      .invoke("attr", "href")
      .then((href) => cy.request(href!))
      .then((res) => {
        expect(res.status).to.eq(200);
        expect(res.headers["content-type"]).to.eq("application/pdf");
        expect(res.headers["x-content-type-options"]).to.eq("nosniff");
      });
    switchUser("coordinator");
    cy.contains("a", address).click();
    cy.contains("#documents", "Approved by Morgan Compliance");
    cy.get("#documents button").should("not.exist");
  });

  it("refuses a file of another type before sending it", () => {
    cy.login("coordinator");
    cy.request("POST", "/bff/api/transactions", {
      propertyAddress: `${Date.now() % 100000} Wrong Type Way`,
      office: "Downtown",
      acceptedDate: isoDate(0),
      closingDate: isoDate(45),
      parties: [
        { role: "buyer", name: "Alex Buyer" },
        { role: "seller", name: "Sam Seller" },
      ],
    })
      .its("body.id")
      .then((id) => cy.visit(`/transactions/${String(id)}`));
    row("Loan approval")
      .find("input[type=file]")
      .selectFile({ contents: Cypress.Buffer.from("hello"), fileName: "notes.txt", mimeType: "text/plain" }, { force: true });
    row("Loan approval").find('[role="alert"]').should("have.text", "Upload a PDF, PNG or JPEG file.");
    row("Loan approval").should("contain", "Nothing uploaded yet.");
  });
});
```

- [ ] **Step 6: Run the Cypress tests**

Run: `npm run lint -w @brokerflow/tests-cypress && npm run e2e -w @brokerflow/tests-cypress`
Expected: PASS, the existing specs included.

- [ ] **Step 7: Commit**

```bash
git add tests/integration/src tests/cypress/cypress
git commit -m "test(stack): documents from upload to approval, over HTTP and in the browser" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Docs

**Files:**
- Create: `docs/adr/ADR-011-documents-through-the-gateway.md`
- Modify: `docs/adr/ADR-005-idempotency-retries-timeouts.md`, `docs/runbook.md`, `README.md`, `services/compliance-node/README.md`

**Interfaces:**
- Consumes: the behaviour and the wording of Tasks 3–12. If a name or a message changed on the way, the docs follow the code.

- [ ] **Step 1: Record the decision**

Create `docs/adr/ADR-011-documents-through-the-gateway.md`:

```markdown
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

- The web server, the gateway and compliance-node each hold a whole file in memory while it passes: up to 10 MB
  per upload or download. That fits an office's use. Larger files or many at once would need streaming or
  presigned links.
- File calls get longer time limits than the rest (ADR-005).
- Uploads and downloads need MinIO and compliance-node. Every change also needs transaction-go. Each refusal names
  what is missing, and nothing is half saved.
- A crash between storing an object and adding its row leaves an object that no row names. It can't be opened and
  does no harm; nothing cleans it up yet.
```

In `docs/adr/ADR-005-idempotency-retries-timeouts.md`, replace:

```markdown
  - Gateway → service calls time out after `SERVICE_TIMEOUT_MS` (5 s); health checks after 2 s.
```

with:

```markdown
  - Gateway → service calls time out after `SERVICE_TIMEOUT_MS` (5 s); health checks after 2 s.
  - Calls that carry a document get longer (ADR-011): web server → gateway `GATEWAY_FILE_TIMEOUT_MS` (30 s, against
    10 s for the rest), gateway → compliance-node `SERVICE_FILE_TIMEOUT_MS` (25 s), compliance-node → MinIO 15 s.
    Each hop waits longer than the one behind it, so the answer names what really failed.
```

- [ ] **Step 2: Add the demo to the runbook**

In `docs/runbook.md`, replace:

```markdown
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent; register, publish and take offers on their own listings |
| `compliance` | Compliance reviewer | Read all transactions; Audit log |
```

with:

```markdown
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones; upload documents, generate the checklist, record signatures; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent, and upload their documents; register, publish and take offers on their own listings |
| `compliance` | Compliance reviewer | Read all transactions; accept or reject documents and approve the file (Compliance reviews); Audit log |
```

In `docs/runbook.md`, replace:

```markdown
npm run test:integration                  # 98 tests
```

with:

```markdown
npm run test:integration                  # 145 tests
```

In `docs/runbook.md`, replace:

```markdown
## Database layout
```

with:

```markdown
## Demo: steps 10–13

From documents to an approved compliance file, on any active transaction, such as the one from step 7. Have seven
small PDF, PNG or JPEG files ready: one for each of the six items and a corrected one. Two files with the same
content count as one.

10. **`coordinator`** (or `agent`, on their own transaction), the transaction → **Documents & compliance** → **Upload** on each of the six items.
11. **`coordinator`**, **Generate checklist**. Each item now shows its status. Steps 10 and 11 work in either order.
12. **`coordinator`**, **Send for signature** on the purchase agreement, the seller's disclosure and the closing disclosure, then **Record signature** for each signer. The signatures are recorded by hand: there is no e-sign provider behind them. All six items are Ready for review.
13. **`compliance`**, **Compliance reviews** → the transaction:
    - **Open** a document, then **Reject** it with a reason, such as the loan approval with "Wrong lender".
    - **`coordinator`**, **Upload new version** on that item.
    - **`compliance`**, **Accept** all six, then **Approve file**. Approval is final: the documents still open, and nothing about them can change.

To show the refusals: sign in as `agent` and open a transaction that isn't theirs (not found); upload a text file
renamed to `.pdf` ("Upload a PDF, PNG or JPEG file."); upload the rejected file again ("This is the file that was
rejected. Upload a corrected one.").

Every step is in the transaction's **Activity** at once, and in **Audit log**.

Over the API:

| Step | Call |
|---|---|
| 10 | `POST /api/v3/transactions/{id}/documents?item=loan_approval`, the file as the body, its type as `Content-Type` and its percent-encoded name in `X-File-Name` |
| 11 | `POST /api/v3/transactions/{id}/checklist` |
| 12 | `POST /api/v3/transactions/{id}/documents/{documentId}/signatures`, then `POST /api/v3/transactions/{id}/signers/{signerId}/sign` |
| 13 | `GET /api/v3/compliance/files?state=needs_review`; `GET .../documents/{documentId}/content`; `POST .../documents/{documentId}/review` `{ decision: "accepted" }` or `{ decision: "rejected", reason }`; `POST .../checklist/approve` |

Items: `purchase_agreement`, `seller_disclosure`, `inspection_report`, `appraisal_report`, `loan_approval`,
`closing_disclosure`. `GET /api/v3/transactions/{id}/documents` shows the whole file, with its document and signer
ids; every change answers with the same.

## Documents

Files are in MinIO, in the bucket `brokerflow-documents`, as `transactions/<transaction id>/<document id>`. Everything
about them (names, versions, signatures, reviews) is in the `compliance` schema (ADR-011). Back up or restore the two
together: a row without its object can't be opened.

- **"Can't reach document storage right now."** MinIO is down or unreachable. Uploads and opening a document wait for
  it. The checklist, signatures and reviews keep working. Check `podman compose ps minio` and
  `podman compose logs minio`; start it with `podman compose up -d --wait minio`. Nothing was saved, so upload again.
- **"Can't reach transaction-go right now."** Every change asks transaction-go about the transaction first. Reading the
  documents waits for it too.
- **"Documents aren't available right now"** on the transaction page: compliance-node is down. The rest of the page works.
- **`could not remove an unused object`** in compliance-node's log: an upload was refused and MinIO didn't answer when
  its file was removed again. The object named there belongs to no document, and can be deleted in the MinIO console.

## Database layout
```

In `docs/runbook.md`, replace:

```markdown
  hand the events to compliance-node within about a second. The gateway sends sign-ins, refreshes,
  sign-outs, refused requests and failed changes itself.
```

with:

```markdown
  hand the events to compliance-node within about a second. compliance-node's own changes (documents, signatures,
  reviews) go straight into the table, in the same database transaction. The gateway sends sign-ins, refreshes,
  sign-outs, refused requests and failed changes itself.
```

- [ ] **Step 3: Update the README files**

In `README.md`, replace:

```markdown
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent; register, publish and take offers on their own listings |
| `compliance` | Compliance reviewer | Read all transactions; Audit log |
```

with:

```markdown
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones; upload documents, generate the checklist, record signatures; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent, and upload their documents; register, publish and take offers on their own listings |
| `compliance` | Compliance reviewer | Read all transactions; accept or reject documents and approve the file (Compliance reviews); Audit log |
```

In `README.md`, replace:

```markdown
To walk through demo steps 1–7 (onboarding an agent to opening a transaction), see the runbook's
[Demo: steps 1–7](docs/runbook.md#demo-steps-17).
```

with:

```markdown
To walk through the demo, see the runbook: [steps 1–7](docs/runbook.md#demo-steps-17), from onboarding an agent to
opening a transaction, and [steps 10–13](docs/runbook.md#demo-steps-1013), from its documents to an approved
compliance file.
```

In `README.md`, replace:

```markdown
10. [agents, listings and reads between services](docs/adr/ADR-010-agents-listings-cross-service-reads.md)
```

with:

```markdown
10. [agents, listings and reads between services](docs/adr/ADR-010-agents-listings-cross-service-reads.md)
11. [documents through the gateway](docs/adr/ADR-011-documents-through-the-gateway.md)
```

Replace `services/compliance-node/README.md` with:

````markdown
# compliance-node: documents, reviews and the audit trail

Keeps two things:

- **A transaction's compliance file:** its documents, the checklist of six items, the signatures and the reviews, up to
  the final approval. The rows are in Postgres and the files themselves in the file store (MinIO).
- **The audit trail:** who did what, and when. The other services send it an event for every change, and it stores them
  in a table that can only be added to, never changed or deleted.

## Where to start reading

| Open | To see |
|---|---|
| [`src/domain/checklist.ts`](src/domain/checklist.ts) | The six items, and how an item's status is worked out |
| [`src/domain/changes.ts`](src/domain/changes.ts) | The rules: what each change needs, and why it is refused |
| [`src/compliance-files.ts`](src/compliance-files.ts) | What happens on an upload, a signature or a review, step by step |
| [`src/file-store.ts`](src/file-store.ts) | How the compliance file is read and written in the database |
| [`src/storage.ts`](src/storage.ts) | How files are kept in MinIO |
| [`src/service.ts`](src/service.ts) | Every call the service answers |
| [`src/audit.ts`](src/audit.ts), [`src/audit-store.ts`](src/audit-store.ts) | What makes an audit event valid, and how it is stored and searched |
| [`migrations`](migrations) | Its tables |
| [`src/main.ts`](src/main.ts) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait compliance-node      # rebuild and start it, with what it needs
podman compose logs -f compliance-node                   # follow its logs
npx turbo run test --filter=@brokerflow/compliance-node  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the [gateway](../../platform/gateway), [transaction-go](../transaction-go),
  [property-go](../property-go) and [backoffice-go](../backoffice-go), on port 9102.
- **Calls:** [transaction-go](../transaction-go), before every change to a compliance file, and MinIO for the files.
- **Database schema:** `compliance`.
- **Contract:** [`compliance.thrift`](../../contracts/thrift/compliance.thrift).
- **Why it works this way:** [ADR-009](../../docs/adr/ADR-009-audit-trail-outbox.md) for the audit trail,
  [ADR-011](../../docs/adr/ADR-011-documents-through-the-gateway.md) for documents.
````

- [ ] **Step 4: Check the links**

Run:

```bash
node -e '
const { existsSync, readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
for (const file of ["README.md", "docs/runbook.md", "services/compliance-node/README.md", "docs/adr/ADR-011-documents-through-the-gateway.md"])
  for (const [, link] of readFileSync(file, "utf8").matchAll(/\]\((?!https?:|#)([^)#]+)/g))
    if (!existsSync(join(dirname(file), link))) console.log(`${file}: ${link} does not exist`);
'
```

Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add docs/adr/ADR-011-documents-through-the-gateway.md docs/adr/ADR-005-idempotency-retries-timeouts.md docs/runbook.md README.md services/compliance-node/README.md
git commit -m "docs: documents through the gateway, and demo steps 10-13" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Final verification

**Files:** none, unless a check fails. A fix goes in its own commit, with a test that fails without it.

**Interfaces:**
- Consumes: everything above, on the running stack from Task 13.

- [ ] **Step 1: The generated code is current, and every static check passes**

```bash
npm run codegen && git status --short contracts
npm run lint && npm run typecheck && npm run validate:descriptors && npm run test:tools
```

Expected: `git status` prints nothing, so codegen changed nothing. The rest pass.

- [ ] **Step 2: Every package's tests, with their coverage gates**

Run: `npm test`
Expected: PASS. `services/compliance-node/src/domain/` is at 90% or more.

- [ ] **Step 3: The stack suites, on images built from the final code**

```bash
npm run stack:up
npm run test:contract
npm run test:integration
npm run e2e -w @brokerflow/tests-cypress
```

`stack:up` needs the user's go-ahead from Task 13. If they gave it only for that task, ask again.
Expected: PASS. The conformance run lists the nine new `ComplianceService` calls, each a reply or a declared exception.

- [ ] **Step 4: The outages, by hand (§11)**

Open a transaction as `coordinator` in one browser and as `compliance` in another. Upload a loan approval and generate the checklist. Count what is saved before and after each outage:

```bash
podman compose exec -T postgres psql -U postgres -d brokerflow -tAc "SELECT count(*) FROM compliance.documents"
podman compose run --rm --no-deps minio-init ls --recursive local/brokerflow-documents | wc -l
```

| Stop | Do | Expect |
|---|---|---|
| `podman compose stop transaction-go` | Upload an appraisal report | "Can't reach transaction-go right now. Try again." Both counts are unchanged. |
| `podman compose start transaction-go`, then `podman compose stop minio` | Upload the appraisal report, and open the loan approval | "Can't reach document storage right now. Try again." The row count is unchanged. |
| (MinIO still stopped) | Accept the loan approval | It is accepted. |
| `podman compose start minio` | Upload the appraisal report again | Version 1. Both counts are one higher. |
| `podman compose stop compliance-node` | Reload the transaction page | "Documents aren't available right now" with Retry. Milestones and parties still show. |
| `podman compose start compliance-node` | Retry | The section is back. |

Finish with `npm run stack:ps`: every container is up and healthy.

- [ ] **Step 5: Look at the screens**

At http://127.0.0.1:8080, as `coordinator`, `compliance`, `agent` and `admin`: the Documents & compliance section before and after the checklist, with a rejected item, and approved; and the Compliance reviews page. Look at 1280 px and at 375 px wide: nothing overlaps, and the page itself never scrolls sideways.

- [ ] **Step 6: Go through the acceptance list**

Check each point of §16 against what ran:

| §16 | Where it was shown |
|---|---|
| 1 | `documents-and-review.cy.ts`; the first describe of `documents.test.ts` |
| 2 | "approval is final" in `documents.test.ts`; the end of the Cypress test |
| 3 | "whose documents" in `documents.test.ts`; the permission matrix in `permissions.test.ts` |
| 4 | "what an upload must be" in `documents.test.ts` |
| 5 | "takes exactly 10 MB, and the same file twice is one version"; the stale review in the first describe |
| 6 | Step 4 above |
| 7 | "every step is in the transaction's Activity" in `documents.test.ts`; "follows an upload through compliance-node" in `tracing.test.ts` |
| 8 | Steps 1–3 above |

- [ ] **Step 7: Finish the branch**

**REQUIRED SUB-SKILL:** Use superpowers:finishing-a-development-branch. Pushing and opening a pull request need the user's word.
