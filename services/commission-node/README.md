# commission-node: commission splits and payouts

**Not built yet.** Today it only starts, creates its tables and reports whether it is healthy. It is meant to
hold commission plans, work out each agent's share, get it approved and send the payout.

## Where to start reading

| Open | To see |
|---|---|
| [`src/handler.ts`](src/handler.ts) | The calls it answers: only the health check for now |
| [`migrations`](migrations) | Its tables, ready for plans, calculations and payouts |
| [`src/main.ts`](src/main.ts) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait commission-node      # rebuild and start it, with what it needs
podman compose logs -f commission-node                   # follow its logs
npx turbo run test --filter=@brokerflow/commission-node  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the [gateway](../../platform/gateway), on port 9104, for the **System** page.
- **Calls:** no other service.
- **Database schema:** `commission`.
- **Contract:** [`commission.thrift`](../../contracts/thrift/commission.thrift). New calls are added there first.
