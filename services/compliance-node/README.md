# compliance-node: the audit trail

Keeps the record of who did what, and when. The other services send it an event for every change, and it
stores them in a table that can only be added to, never changed or deleted.

Checklists, documents and reviews are planned: their tables exist, and the service checks that the file
store (MinIO) is ready, but nothing uses them yet.

## Where to start reading

| Open | To see |
|---|---|
| [`src/service.ts`](src/service.ts) | Every call the service answers |
| [`src/audit.ts`](src/audit.ts) | What makes an audit event or a search valid |
| [`src/audit-store.ts`](src/audit-store.ts) | How it reads and writes the database |
| [`src/storage.ts`](src/storage.ts) | The connection to the file store |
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
- **Calls:** no other service; only MinIO, for documents.
- **Database schema:** `compliance`.
- **Contract:** [`compliance.thrift`](../../contracts/thrift/compliance.thrift).
