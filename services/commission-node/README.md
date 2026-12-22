# commission-node: commission splits and payouts

It holds the commission plans, works out a closed sale's commission, takes it through approval
(maker-checker) and records the payouts. The rules are in
[ADR-014](../../docs/adr/ADR-014-commission-and-payouts.md).

## Where to start reading

| Open | To see |
|---|---|
| [`src/handler.ts`](src/handler.ts) | The calls it answers |
| [`src/domain/lifecycle.ts`](src/domain/lifecycle.ts) | What each status allows, and the refusals |
| [`src/domain/money.ts`](src/domain/money.ts) | The money rules |
| [`src/store.ts`](src/store.ts) | Saving each change with its audit event |
| [`src/reads.ts`](src/reads.ts) | Reading the sale and its offer from transaction-go and property-go |
| [`migrations`](migrations) | Its tables and the two seeded plans |
| [`src/main.ts`](src/main.ts) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait commission-node      # rebuild and start it, with what it needs
podman compose logs -f commission-node                   # follow its logs
npx turbo run test --filter=@brokerflow/commission-node  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the [gateway](../../platform/gateway), on port 9104.
- **Calls:** [transaction-go](../transaction-go) and [property-go](../property-go) to read the sale and its offer
  when Finance calculates, and [compliance-node](../compliance-node) to hand over audit events.
- **Database schema:** `commission`.
- **Contract:** [`commission.thrift`](../../contracts/thrift/commission.thrift). New calls are added there first.
