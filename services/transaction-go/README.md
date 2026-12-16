# transaction-go: deals, milestones and deadlines

Runs a property deal from opening to closing. It opens transactions (typed in, or from an accepted offer),
gives each one six milestones with due dates, marks milestones complete, and works out whether each is on
track, at risk, overdue or complete. It also counts them for the dashboard.

The Go code has three layers: `handler` receives a call, `domain` decides, `store` saves.

## Where to start reading

| Open | To see |
|---|---|
| [`internal/domain/template.go`](internal/domain/template.go) | The six milestones and how their due dates are set |
| [`internal/domain/health.go`](internal/domain/health.go) | When a milestone is at risk or overdue |
| [`internal/handler/handler.go`](internal/handler/handler.go) | Every call the service answers |
| [`internal/store/postgres.go`](internal/store/postgres.go) | How it reads and writes the database |
| [`migrations`](migrations) | Its tables |
| [`cmd/transaction-go/main.go`](cmd/transaction-go/main.go) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait transaction-go      # rebuild and start it, with what it needs
podman compose logs -f transaction-go                   # follow its logs
npx turbo run test --filter=@brokerflow/transaction-go  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the [gateway](../../platform/gateway), on port 9101.
- **Calls:** [property-go](../property-go) to read accepted offers, and [compliance-node](../compliance-node)
  to hand over audit events.
- **Database schema:** `transactions`.
- **Contract:** [`transaction.thrift`](../../contracts/thrift/transaction.thrift).
