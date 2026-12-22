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
  [property-go](../property-go), [backoffice-go](../backoffice-go), [partner-python](../partner-python) and
  [commission-node](../commission-node), on port 9102.
- **Calls:** [transaction-go](../transaction-go), before every change to a compliance file, and MinIO for the files.
- **Database schema:** `compliance`.
- **Contract:** [`compliance.thrift`](../../contracts/thrift/compliance.thrift).
- **Why it works this way:** [ADR-009](../../docs/adr/ADR-009-audit-trail-outbox.md) for the audit trail,
  [ADR-011](../../docs/adr/ADR-011-documents-through-the-gateway.md) for documents.
