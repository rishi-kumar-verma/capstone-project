# backoffice-go: agents, licenses and offices

Brings new agents on board and tracks their licenses. The office manager adds an agent with a license, and
the managing broker verifies or rejects it. It also lists the offices.

A table for teams exists, but nothing uses it yet, and there are no reports yet.

The Go code has three layers: `handler` receives a call, `domain` decides, `store` saves.

## Where to start reading

| Open | To see |
|---|---|
| [`internal/domain/rules.go`](internal/domain/rules.go) | The rules for onboarding agents and deciding licenses |
| [`internal/handler/handler.go`](internal/handler/handler.go) | Every call the service answers |
| [`internal/store/postgres.go`](internal/store/postgres.go) | How it reads and writes the database |
| [`migrations`](migrations) | Its tables |
| [`cmd/backoffice-go/main.go`](cmd/backoffice-go/main.go) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait backoffice-go      # rebuild and start it, with what it needs
podman compose logs -f backoffice-go                   # follow its logs
npx turbo run test --filter=@brokerflow/backoffice-go  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the [gateway](../../platform/gateway) and [property-go](../property-go), on port 9105.
- **Calls:** [compliance-node](../compliance-node) to hand over audit events.
- **Database schema:** `backoffice`.
- **Contract:** [`backoffice.thrift`](../../contracts/thrift/backoffice.thrift).
