# property-go: properties, listings and offers

Keeps properties and their listings. A listing starts as a draft and can be published once its agent's license
is verified. It then takes offers, which are accepted or rejected. An accepted offer can be opened as a
transaction. When transaction-go closes that sale it asks this service to mark the listing sold (`markSold`);
marking it twice changes nothing.

A table for showings exists, but nothing uses it yet.

The Go code has three layers: `handler` receives a call, `domain` decides, `store` saves.

## Where to start reading

| Open | To see |
|---|---|
| [`internal/domain/rules.go`](internal/domain/rules.go) | What makes a property or offer valid, and when a listing can be published |
| [`internal/handler/handler.go`](internal/handler/handler.go) | Every call the service answers |
| [`internal/handler/agents.go`](internal/handler/agents.go) | How it looks up the listing agent |
| [`internal/store/postgres.go`](internal/store/postgres.go) | How it reads and writes the database |
| [`migrations`](migrations) | Its tables |
| [`cmd/property-go/main.go`](cmd/property-go/main.go) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait property-go      # rebuild and start it, with what it needs
podman compose logs -f property-go                   # follow its logs
npx turbo run test --filter=@brokerflow/property-go  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the [gateway](../../platform/gateway), [transaction-go](../transaction-go) and
  [commission-node](../commission-node), on port 9106.
- **Calls:** [backoffice-go](../backoffice-go) to read the listing agent, and
  [compliance-node](../compliance-node) to hand over audit events.
- **Database schema:** `property`.
- **Contract:** [`property.thrift`](../../contracts/thrift/property.thrift).
