# partner-python: outside partners

**Not built yet.** Today it only starts, creates its tables and reports whether it is healthy. It is meant to
give work to outside partners, take their updates and watch their deadlines.

## Where to start reading

| Open | To see |
|---|---|
| [`src/partner_service/handler.py`](src/partner_service/handler.py) | The calls it answers: only the health check for now |
| [`migrations`](migrations) | Its tables, ready for partner tasks and their status |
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

- **Called by:** the [gateway](../../platform/gateway), on port 9103, for the **System** page.
- **Calls:** no other service.
- **Database schema:** `partner`.
- **Contract:** [`partner.thrift`](../../contracts/thrift/partner.thrift). New calls are added there first.
