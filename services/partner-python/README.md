# partner-python: outside partners

Keeps the tasks that outside partners do for a sale. The coordinator assigns a task to an escrow, title, mortgage,
inspection or appraisal partner, with a time allowed in hours, and records how it goes: in progress, blocked,
escalated, done. The service works out whether each open task is on track, due soon or overdue when it is read.

The Python code has three layers: `handler` receives a call, `domain` decides, `store` saves.

## Where to start reading

| Open | To see |
|---|---|
| [`src/partner_service/domain.py`](src/partner_service/domain.py) | The rules: what a task needs, how its status may change, when it is overdue |
| [`src/partner_service/handler.py`](src/partner_service/handler.py) | Every call the service answers |
| [`src/partner_service/store.py`](src/partner_service/store.py) | How it reads and writes the database |
| [`src/partner_service/transactions.py`](src/partner_service/transactions.py) | How it asks transaction-go for a transaction |
| [`migrations`](migrations) | Its tables |
| [`src/partner_service/main.py`](src/partner_service/main.py) | How it starts |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait partner-python      # rebuild and start it, with what it needs
podman compose logs -f partner-python                   # follow its logs
npx turbo run test --filter=@brokerflow/partner-python  # its tests (Podman must be running)
```

Run `uv sync --all-packages` once before the tests.

## Talks to

- **Called by:** the [gateway](../../platform/gateway) and [transaction-go](../transaction-go), on port 9103.
- **Calls:** [transaction-go](../transaction-go) to check that a transaction is active before it gets a task, and
  [compliance-node](../compliance-node) to hand over audit events.
- **Database schema:** `partner`.
- **Contract:** [`partner.thrift`](../../contracts/thrift/partner.thrift).
