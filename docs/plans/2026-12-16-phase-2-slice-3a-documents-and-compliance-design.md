# BrokerFlow Nexus — Phase 2, Slice 3a: Documents and Compliance

Date: 2026-12-16. Requirements: [`docs/requirements/brokerflow-nexus.md`](../requirements/brokerflow-nexus.md).
Builds on: [slice 1, the audit trail](2026-12-14-phase-2-slice-1-audit-trail-design.md) and [slice 2, agent to transaction](2026-12-14-phase-2-slice-2-agent-to-transaction-design.md) (both merged).

## 1. Purpose

Slice 3a builds steps 10–13 of the doc's demo flow: upload documents, generate the compliance checklist, complete the e-sign workflow and perform the compliance review. After this slice a transaction's documents are collected, signed, checked and approved in the app, and every step is in the audit trail.

Slice 3 was planned as one slice for steps 9–14. It is split in two because it is larger than slice 2: it needs file uploads, which nothing in the stack carries today, and an audit outbox for Python.

| # | Slice | Demo steps | Services |
|---|---|---|---|
| 1 | Audit trail (merged) | 18 | compliance-node, gateway, transaction-go, web-hydra |
| 2 | Agent to transaction (merged) | 1–7 | backoffice-go, property-go, transaction-go, gateway, web-hydra |
| **3a** | **Documents and compliance** (this spec) | 10–13 | compliance-node, gateway, web-server, web-hydra |
| 3b | Partner tasks and closing | 9, 14 | partner-python, transaction-go, property-go |
| 4 | Commission and payout, plus the full-flow checks | 15–17 | commission-node |

Step 8, generating milestones, already happens when a transaction is opened.

In this spec, a transaction's **file** is its checklist, documents, signatures and reviews together. A **document** is one uploaded version.

## 2. Decisions

| Question | Decision |
|---|---|
| What is on the checklist? | Six fixed items, the same for every transaction (§3). |
| How does e-sign work? | It is simulated. The coordinator sends a document for signature and records each signature as it comes back, standing in for a provider's callback. |
| How does the review work? | The compliance reviewer accepts or rejects each item's latest version, then approves the whole file. Approval locks the documents. Slice 3b will require it before closing. |
| Who uploads? | Coordinators on any transaction, agents on their own. Everyone who can read a transaction can open its documents. |
| How do files travel? | Through the stack: browser → web server → gateway → compliance-node over Thrift → MinIO. Every hop keeps today's sign-in, permission and audit checks. MinIO stays unreachable from the browser. Recorded in ADR-011. |
| Where do the rules get the transaction's facts? | compliance-node reads the transaction from transaction-go before every change, the pattern of ADR-010. |

## 3. The checklist

| Item | Signed by |
|---|---|
| Purchase agreement | buyers and sellers |
| Seller's disclosure | sellers and buyers |
| Inspection report | — |
| Appraisal report | — |
| Loan approval | — |
| Closing disclosure | buyers |

Every buyer or seller on the transaction signs. A transaction always has at least one of each.

An item's status comes from its latest version, checked in this order:

| Status | When |
|---|---|
| **Missing** | Nothing is uploaded. |
| **Rejected** | The reviewer's latest decision on this version is a rejection. Shows the reason. |
| **Accepted** | The reviewer's latest decision on this version is an acceptance. |
| **Awaiting signatures** | The item needs signatures and this version does not have them all, whether or not it has been sent. |
| **Ready for review** | Anything else. |

Once the checklist is generated, the file has a state, checked in this order:

| State | When | Label |
|---|---|---|
| `approved` | The reviewer approved the file. | Approved |
| `ready_to_approve` | All six items are Accepted. | Ready to approve |
| `needs_review` | At least one item is Ready for review. | Needs review |
| `waiting` | Anything else: the reviewer has nothing to do yet. | Waiting on others |

## 4. The demo, steps 10–13

| Step | Who | What happens |
|---|---|---|
| 10 Upload documents | Coordinator or agent | On the transaction page, uploads a file to each of the six items. |
| 11 Generate checklist | Coordinator | **Generate checklist** starts the compliance file. Each item now shows its status. |
| 12 Complete e-sign | Coordinator | **Send for signature** on the purchase agreement, seller's disclosure and closing disclosure, then **Record signature** for each signer. The items become Ready for review. |
| 13 Compliance review | Compliance reviewer | Opens the transaction from **Compliance reviews**, opens each file and accepts it. One is rejected with a reason, the coordinator uploads a new version, and the reviewer accepts that. **Approve file** locks the documents. |

Uploading and generating can happen in either order. Signing and reviewing need the checklist.

## 5. Rules

They live in `services/compliance-node/src/domain/`, as pure functions. Critical logic: gated at 90%.

**Every change**

- compliance-node first reads the transaction from transaction-go with the caller's RequestContext. Outside the caller's scope it answers NotFound. A transaction that is closed or cancelled is refused: "This transaction is not active, so its documents can't change."
- Once the file is approved, every change is refused: "This file is approved, so its documents can't change." Generating or approving again is a repeat, not a change: it still answers with the file.
- Every change answers with the whole updated file.

**Uploading**

- The file must be 1 byte to 10 MB (10 × 1024 × 1024 bytes).
- Its first bytes must be those of a PDF, PNG or JPEG. They decide the stored type. The type the browser sent and the file's name do not.
- The file name is 1–200 characters after removing any folder path and control characters.
- A new upload becomes the item's next version, starting at 1. Earlier versions stay readable and can't be changed.
- A file identical to the item's latest version (same SHA-256) adds nothing and answers with the file as it is, so a retry is safe. If that version was rejected, the upload is refused: "This is the file that was rejected. Upload a corrected one."
- A new version starts without signatures or a review. Open signatures on the version before it can no longer be recorded.

**Generating**

- Once per transaction. Generating again answers with the existing file.
- It copies the transaction's address and closing date, so that the reviewer's list calls nothing else.

**Signing**

- Only an item that needs signatures can be sent, only its latest version, and only after the checklist is generated.
- Sending creates one signer for each matching party, with their name and role at that moment. Sending the same version again answers with the file as it is.
- Recording a signature needs the document to still be the item's latest version: "A newer version was uploaded. Send that one." Recording one twice changes nothing.
- Signing stays possible on a rejected version, so that a rejection the reviewer takes back doesn't leave the item stuck.

**Reviewing**

- The reviewer decides on a document by its id. If it is no longer the item's latest version, the decision is refused: "A newer version was uploaded. Review that one."
- Accepting needs every signature the item requires: "Waiting for 1 more signature."
- Rejecting needs a reason of 1–500 characters.
- The reviewer can change a decision until the file is approved. The latest decision counts and the earlier ones are kept. Repeating the same decision changes nothing.
- Approving needs all six items Accepted: "2 items are not accepted yet." It is final: nothing reopens an approved file in this slice.

## 6. Data model

Everything is in compliance-node (schema `compliance`). The migration `1797379200000_documents-and-reviews.sql` drops `documents`, `checklists` and `reviews`, which never held data, and creates:

**`documents`** — one row per uploaded version, never updated.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | |
| `transaction_id` | uuid | |
| `item` | text | Check: the six item keys |
| `version` | int | Unique with `transaction_id` and `item` |
| `file_name` | text | |
| `content_type` | text | Check: `application/pdf`, `image/png`, `image/jpeg` |
| `size_bytes` | int | |
| `sha256` | text | Hex |
| `object_key` | text, unique | `transactions/<transaction id>/<document id>` |
| `uploaded_by`, `uploaded_at` | text, timestamptz | |

**`checklists`** — one row per transaction, created by Generate.

| Column | Type | Notes |
|---|---|---|
| `transaction_id` | uuid, primary key | |
| `address`, `closing_date` | text, date | Copied from transaction-go |
| `generated_by`, `generated_at` | text, timestamptz | |
| `approved_by`, `approved_at` | text, timestamptz | Null until approved |
| `state` | text | Check: the four states of §3 |
| `ready_items`, `accepted_items` | int | Counts for the reviewer's list |

**`envelopes`** — one row per document sent for signature: `id`, `document_id` (unique), `sent_by`, `sent_at`.

**`signers`** — one row per signer: `id`, `envelope_id`, `position`, `role` (`buyer` or `seller`), `name`, `signed_at`, `recorded_by`. Emails are not copied.

**`reviews`** — one row per decision, never updated: `id`, `document_id`, `decision` (`accepted` or `rejected`), `reason` (required when rejected), `seq` (an identity column: the order of the decisions, since a clock can tie or step back), `reviewer_id`, `decided_at`. An index on `(document_id, seq DESC)`.

Index for the reviewer's list: `checklists (state, closing_date)`.

Item statuses are worked out from these rows and not stored. `state`, `ready_items` and `accepted_items` are stored so that the list can filter and page. One function computes all three, and each change writes them in its own database transaction.

**One change at a time.** Each change takes `pg_advisory_xact_lock` on the transaction's id before it reads anything, so two changes to one file can't interleave. It works before a checklist row exists.

**Saving an upload**, in order:

1. Check the file's size, type and name.
2. Read the transaction from transaction-go.
3. Put the object in MinIO under a new id. No key is ever reused.
4. In one database transaction: take the lock, apply the rules, then insert the document, the checklist counts and the audit event.
5. If step 4 refuses, fails or adds nothing, remove the object. If that removal fails, log it.

A crash between steps 3 and 4 can leave an object that no row names. It takes up space and can't be opened.

## 7. Thrift contract

All additions to `compliance.thrift`. No existing field or method changes.

```thrift
enum ChecklistItemType {
  PURCHASE_AGREEMENT = 1, SELLER_DISCLOSURE = 2, INSPECTION_REPORT = 3,
  APPRAISAL_REPORT = 4, LOAN_APPROVAL = 5, CLOSING_DISCLOSURE = 6
}
enum ItemStatus { MISSING = 1, AWAITING_SIGNATURES = 2, READY_FOR_REVIEW = 3, ACCEPTED = 4, REJECTED = 5 }
enum FileState { NEEDS_REVIEW = 1, WAITING = 2, READY_TO_APPROVE = 3, APPROVED = 4 }
enum SignerRole { BUYER = 1, SELLER = 2 }
enum ReviewDecision { ACCEPTED = 1, REJECTED = 2 }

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
  4: required string decidedAt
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
  8: required string uploadedAt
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
struct DocumentContent { 1: required string fileName; 2: required string contentType; 3: required binary content }
struct ReviewDocumentRequest {
  1: required string transactionId
  2: required string documentId
  3: required ReviewDecision decision
  4: optional string reason
}
struct FileSummary {
  1: required string transactionId
  2: required string address
  3: required common.ISODate closingDate
  4: required FileState state
  5: required i32 readyItems
  6: required i32 acceptedItems
  7: required i32 totalItems
}
struct FileFilter { 1: optional FileState state }
struct FilePage { 1: required list<FileSummary> items; 2: required common.PageInfo page }

service ComplianceService {
  // … existing operations …
  /** Not scoped: the gateway reads the transaction under the caller's scope first. */
  ComplianceFile getComplianceFile(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound)
  DocumentContent getDocumentContent(1: common.RequestContext rc, 2: string transactionId, 3: string documentId)
    throws (1: common.NotFound notFound, 2: common.Unavailable unavailable)
  ComplianceFile uploadDocument(1: common.RequestContext rc, 2: UploadDocumentRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)
  ComplianceFile generateChecklist(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)
  ComplianceFile sendForSignature(1: common.RequestContext rc, 2: string transactionId, 3: string documentId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)
  ComplianceFile recordSignature(1: common.RequestContext rc, 2: string transactionId, 3: string signerId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)
  ComplianceFile reviewDocument(1: common.RequestContext rc, 2: ReviewDocumentRequest req)
    throws (1: common.ValidationError invalid, 2: common.NotFound notFound, 3: common.Conflict conflict, 4: common.Unavailable unavailable)
  ComplianceFile approveFile(1: common.RequestContext rc, 2: string transactionId)
    throws (1: common.NotFound notFound, 2: common.Conflict conflict, 3: common.Unavailable unavailable)
  /** Generated checklists, soonest closing date first. */
  FilePage listFiles(1: common.RequestContext rc, 2: FileFilter filter, 3: common.PageRequest page)
    throws (1: common.ValidationError invalid)
}
```

A document or signer that belongs to another transaction answers NotFound, and so does an id that isn't a UUID. A transaction with nothing uploaded answers with six Missing items.

**Calling transaction-go.** compliance-node calls `getTransaction` before it opens its database transaction, with a 2-second timeout. It forwards the caller's RequestContext, so the user, scope, request id and correlation id carry through. The URL comes from `TRANSACTION_GO_URL`. A timeout or transport failure becomes `common.Unavailable` with dependency `transaction-go`. The Node kit gains a helper for this, matching the Go kit's `DependencyError`.

transaction-go's audit relay also calls compliance-node. The two don't form a loop: `getTransaction` calls nothing, and the relay runs in the background and retries. Neither service needs the other to start.

**Calling MinIO.** Uploads, downloads and removals have a 15-second timeout. A failure becomes `common.Unavailable` with dependency `document storage`.

**Request size.** The Node kit's Thrift server has no limit today. `createServiceApp` gains `maxBodyBytes`, which answers 413 above it. compliance-node sets 11 MB: the file plus its envelope.

## 8. Actions and details

compliance-node owns `audit_events`, so it inserts each event in the same database transaction as the change, with no outbox (slice 1, §2). The resource is always the transaction, so the events show in its Activity section.

| Action | Details |
|---|---|
| `document.upload` | `item`, `version`, `sha256` |
| `checklist.generate` | — |
| `signature.request` | `item`, `version`, `signers` (count) |
| `signature.record` | `item`, `version`, `signer` (name) |
| `document.accept` | `item`, `version` |
| `document.reject` | `item`, `version`, `reason` |
| `checklist.approve` | — |

`item` is the item's title, e.g. "Purchase agreement". File names are left out: they can hold personal details. A request that changes nothing (a repeat) records nothing.

The gateway keeps recording refusals and failed changes. Refusals by permission use the permission's name: `document.upload`, `checklist.manage`, `compliance.review`. `AUDIT_ACTIONS` and the Audit log's labels gain the seven actions and the last two names. Successful reads, including opening a document, are not recorded, as today.

## 9. REST API and permissions

All under `/api/v3`.

| Method and path | Permission | Notes |
|---|---|---|
| `GET /transactions/:id/documents` | `transaction:read` | The file. Reads the transaction first, so outside the caller's scope it answers 404. |
| `GET /transactions/:id/documents/:documentId/content` | `transaction:read` | The bytes. Reads the transaction first. |
| `POST /transactions/:id/documents?item=purchase_agreement` | `document:upload` | Body: the file itself. Header `X-File-Name`: the name, percent-encoded. |
| `POST /transactions/:id/checklist` | `checklist:manage` | |
| `POST /transactions/:id/documents/:documentId/signatures` | `checklist:manage` | Sends it for signature |
| `POST /transactions/:id/signers/:signerId/sign` | `checklist:manage` | Records the signature |
| `POST /transactions/:id/documents/:documentId/review` | `compliance:review` | Body `{ decision, reason? }` |
| `POST /transactions/:id/checklist/approve` | `compliance:review` | |
| `GET /compliance/files?state=&page=&pageSize=` | `compliance:review` | The reviewer's list |

Every change answers 200 with the whole file.

New permissions (in `platform/security/src/permissions.json`, `PERMISSIONS` in the API contracts and the web test helpers):

| Permission | Coordinator | Compliance | Finance | Office manager | Managing broker | Agent | Admin |
|---|---|---|---|---|---|---|---|
| `document:upload` | all | | | | | own | |
| `checklist:manage` | all | | | | | | |
| `compliance:review` | | all | | | | | |

The reviewer can't upload, and those who upload can't review. Admin stays read-only.

### Uploads

- **The body is the file, not a form.** The web server refuses every change that isn't JSON, because another site's form can't send JSON. This one route also accepts `application/pdf`, `image/png` and `image/jpeg`, which another site's form can't send either. It does not accept `multipart/form-data`, which a form can.
- **Checks come before reading.** The web server checks the session, and the gateway the token and permission, before either reads the body. Each stops reading above 10 MB and answers 413 "The file is larger than 10 MB." Any other type answers 415 "Upload a PDF, PNG or JPEG file."
- **The name travels in a header.** File names can hold personal details, and addresses end up in logs and traces.
- **The web server keeps the bytes until the gateway answers**, so that it can send them again after refreshing the access token.

### Downloads

- The web server gets its own route for document content, because the pass-through reads every answer as JSON.
- The answer carries the stored type, `Content-Disposition: inline` with the file name, `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`. The stored type is always one of the three, so the browser never treats an upload as a web page.

### Time limits

| Hop | Uploads and downloads | Everything else |
|---|---|---|
| web server → gateway | 30 s | 10 s (today) |
| gateway → compliance-node | 25 s | 5 s (today) |
| compliance-node → MinIO | 15 s | — |
| compliance-node → transaction-go | 2 s | 2 s |

## 10. Screens (web-hydra)

### Documents & compliance, on the transaction page

A full-width section between the milestones and Activity. It loads on its own, so the rest of the page works without it.

- **One row per item:** title, status (an icon and a word), the latest version with its number, uploader and date, and its actions. The row also lists its signers, each Waiting or Signed with the date, and its rejection reason.
- **Before the checklist is generated,** the rows show only what is uploaded, without statuses. With `checklist:manage`, **Generate checklist** shows above them.
- **Actions, by permission,** while the transaction is active and the file isn't approved:
  - `document:upload`: **Upload**, or **Upload new version**. The size and type are checked before sending. While a file is sending, the row says so and its buttons are off.
  - `checklist:manage`: **Send for signature**, then **Record signature** beside each waiting signer.
  - `compliance:review`: **Accept** and **Reject**. Reject asks for its reason inline, like a license rejection. **Accept** is off while signatures are missing, and the row says why. Once decided, the row offers the other decision.
- **Approve file** shows for the reviewer once all six are Accepted. It asks to confirm, because approval is final.
- **Approved:** a notice says who approved the file and when, and the actions disappear.
- **Open** shows a version in a new tab. **Earlier versions** expands the older ones.
- After each change, the section updates from the answer and Activity reloads straight away: these events need no relay.

Each button's accessible name says which item it acts on, e.g. "Accept Purchase agreement".

### Compliance reviews (`/compliance`)

- In the sidebar for `compliance:review`, after Dashboard.
- A table, soonest closing first: address, closing date, state, and progress ("2 to review, 3 of 6 accepted"). Each row links to the transaction's Documents & compliance section.
- A state filter, kept in the URL: All, Needs review (the default), Waiting on others, Ready to approve and Approved.

On phones the rows stack and the table scrolls inside its card. Loading, empty and error states follow the Listings page.

## 11. Failure handling

| Failure | What happens |
|---|---|
| transaction-go down during a change | 503 "Can't reach transaction-go right now. Try again." Nothing is saved, in MinIO or the database. |
| MinIO down during an upload or download | 503 "Can't reach document storage right now. Try again." Nothing is saved. Checklist, signature and review changes still work. |
| compliance-node down | The section shows "Documents aren't available right now" with Retry. The rest of the transaction page works. |
| The database refuses or fails after the object is stored | The object is removed. |
| An upload times out but was saved | The retry sends the same bytes, so no second version is added. |
| Two people upload to one item at once | The lock runs them one after the other, as two versions. |
| A new version arrives while the reviewer reads the old one | Their decision is refused with 409 and the section reloads. |
| Two reviewers decide at once | Both decisions are kept, and the later one counts. |
| The file is too large or the wrong type | The page says so before sending. If it is sent anyway, 413, 415 or 400 with the reason. |

## 12. Observability

- Traces run from the web server through the gateway and compliance-node to transaction-go, Postgres and MinIO. Trace attributes and logs hold ids, sizes and item names, never file names or contents.
- No new dashboards: the existing request and latency charts cover compliance-node.
- The doc's p95 targets are measured in slice 4.

## 13. Testing

| Layer | What |
|---|---|
| Unit, compliance-node | `src/domain`: every rule in §5 and every status and state in §3, gated at 90% as critical logic. Handler tests with fakes of transaction-go and the stores: Unavailable, NotFound, refusals and repeats, and removal of the object when saving fails. |
| Stores, compliance-node | Against Postgres and MinIO (Testcontainers): the migration, versions, the lock with two changes at once, the audit event in the same transaction, and a 10 MB file stored and read back unchanged. |
| Unit, Node kit | `maxBodyBytes`, the dependency helper, and a 10 MB binary field through the Thrift client and server. |
| Unit, gateway | Every route, and the permission matrix for all seven roles. The body limit, the accepted types and the download headers. |
| Unit, web server | The upload route's types, limit and session check; that other routes still refuse anything but JSON; sending the file again after a token refresh; reading a download whole from the gateway within its limit before sending it, so that a slow browser can't run into the limit. |
| Unit, web | The section for each role and status, client-side file checks, and the Compliance reviews page. |
| Integration | Steps 10–13 through the gateway, and the refusals: an agent on another agent's transaction (404), a wrong type, a stale version (409), and any change after approval (409). |
| Contract | The compatibility check accepts the additions. Conformance calls the nine new operations. |
| Cypress | `documents-and-review.cy.ts`: steps 10–13 as coordinator and reviewer, with one rejection and its corrected version. |
| By hand, on the stack | Stop transaction-go, then MinIO, and check the two messages in §11 and that nothing was saved. |

Test files are small valid PDF, PNG and JPEG files that the tests build themselves.

## 14. Docs

- **ADR-011: documents through the gateway.** Why files pass through the stack and not by presigned MinIO links, why the body is the file itself, and how objects and rows stay in step.
- **Runbook:** "Demo: steps 10–13", and what to do when document storage is unreachable.
- **README files:** the root's demo-users table, and compliance-node's page, which says today that documents and reviews are planned.

## 15. Out of scope

- Partner tasks, closing gated on approval, and marking the listing sold (slice 3b).
- Reopening an approved file.
- A real e-sign provider, signing pages for the parties, and stamping signatures into the PDF.
- Virus scanning, deleting documents, thumbnails and previews inside the page.
- Checklists that vary by transaction, and waiving an item.
- Email notices and reminders.
- Recording who opened a document.
- Cleaning up objects left by a crash.

## 16. Acceptance

1. On a transaction from slice 2, the coordinator uploads the six documents, generates the checklist, sends three items for signature and records every signature. The reviewer finds the file under Compliance reviews, rejects one item, accepts its corrected version and the other five, and approves the file.
2. After approval, uploading, signing and reviewing are refused, and the documents can still be opened.
3. Riley uploads to their own transaction and can't see another agent's documents. The coordinator can't review, the reviewer can't upload, and admin can open documents but change nothing.
4. A renamed text file, an empty file and a file over 10 MB are refused with the reason, and no version is added.
5. Uploading the same file twice gives one version. Deciding on a version that has been replaced is refused.
6. With transaction-go stopped, a change answers 503 naming it and saves nothing. With MinIO stopped, uploads and downloads do the same, and a review decision still works.
7. Every action in §8 appears in the transaction's Activity and in the Audit log. Jaeger shows an upload as one trace from the web server to transaction-go.
8. All gates pass: lint, unit tests with coverage (`src/domain` ≥ 90%), integration, contract and Cypress.
