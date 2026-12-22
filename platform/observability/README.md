# observability: what every service needs to run

A starter kit for each language, not a running program. Each kit gives a service the same basics: starting up,
answering calls, reporting its health, writing logs, sending traces and metrics, and connecting to the database.

| Folder | Used by | Start reading at |
|---|---|---|
| [`go`](go) | transaction-go, property-go, backoffice-go | [`go/server.go`](go/server.go) |
| [`node`](node) | compliance-node, commission-node, the gateway, the web server | [`node/src/server.ts`](node/src/server.ts) |
| [`python`](python) | partner-python | [`python/src/brokerflow_observability/app.py`](python/src/brokerflow_observability/app.py) |

Each kit also has an audit outbox ([`go/audit`](go/audit), [`node/src/audit.ts`](node/src/audit.ts),
[`audit.py`](python/src/brokerflow_observability/audit.py)), which makes sure that no change is missing from the audit
trail, even when compliance-node is down. Each kit also has a caller for other services' Thrift endpoints
([`go/thriftclient.go`](go/thriftclient.go), [`node/src/thrift-client.ts`](node/src/thrift-client.ts),
[`thrift_client.py`](python/src/brokerflow_observability/thrift_client.py)).

## Run and test it

It has nothing to start. From the repository root, with Podman running:

```sh
npx turbo run test --filter=@brokerflow/observability-go
npx turbo run test --filter=@brokerflow/observability
npx turbo run test --filter=@brokerflow/observability-python
```

A change here affects every service that uses the kit, so run their tests too: `npm test`.

## Talks to

- **Sends traces and metrics to:** the Collector, set up in [`deploy/podman`](../../deploy/podman). You see them in
  Jaeger and Grafana.
- **Why it works this way:** [ADR-008](../../docs/adr/ADR-008-observability.md) and, for the audit trail,
  [ADR-009](../../docs/adr/ADR-009-audit-trail-outbox.md).
