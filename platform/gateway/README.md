# gateway: the single entry point to the services

Every request to a service comes through here. The gateway checks who is asking and whether they may do it,
checks the data, calls the right service and turns the answer into JSON. It also records sign-ins and refused
requests in the audit trail.

## Where to start reading

| Open | To see |
|---|---|
| [`src/app.ts`](src/app.ts) | What happens to every request, in order |
| [`src/routes`](src/routes) | The addresses, one file per subject |
| [`src/middleware/auth.ts`](src/middleware/auth.ts) | The check for "who are you" and "may you do this" |
| [`src/clients.ts`](src/clients.ts) | Calling the six services |
| [`src/mappers`](src/mappers) | Turning service answers into JSON, and back |
| [`src/auth/users.ts`](src/auth/users.ts) | The demo users |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait gateway      # http://127.0.0.1:8081/healthz
podman compose logs -f gateway
npx turbo run test --filter=@brokerflow/gateway
```

## Talks to

- **Called by:** the [web server](../../apps/web-server).
- **Calls:** the six [services](../../services), and Redis for sign-in tokens.
- **Contracts:** JSON from [`contracts/api`](../../contracts/api) on one side,
  [`contracts/thrift`](../../contracts/thrift) on the other.
- **Why it works this way:** [ADR-003](../../docs/adr/ADR-003-gateway-and-bff.md).
