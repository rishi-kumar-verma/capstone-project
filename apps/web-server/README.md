# web-server: serves the website and handles sign-in

Stands between the browser and the gateway. It sends the website's files, signs people in and out, keeps their
session in Redis, and passes their requests on. The browser only ever holds a session cookie: the access tokens
stay here. This is often called a "backend for frontend", hence `/bff` in the addresses.

## Where to start reading

| Open | To see |
|---|---|
| [`src/app.ts`](src/app.ts) | What happens to every request, in order |
| [`src/routes/bff.ts`](src/routes/bff.ts) | Sign-in, sign-out and passing requests on |
| [`src/session.ts`](src/session.ts) | How sessions are kept in Redis |
| [`src/gateway-client.ts`](src/gateway-client.ts) | Calling the gateway and renewing tokens |
| [`flags.json`](flags.json) | Features that can be switched on and off |

## Run and test it

From the repository root:

```sh
podman compose up -d --build --wait web-server      # http://127.0.0.1:8080
podman compose logs -f web-server
npx turbo run test --filter=@brokerflow/web-server  # its tests (Podman must be running)
```

## Talks to

- **Called by:** the browser.
- **Calls:** the [gateway](../../platform/gateway), and Redis for sessions.
- **Why it works this way:** [ADR-003](../../docs/adr/ADR-003-gateway-and-bff.md) and
  [ADR-004](../../docs/adr/ADR-004-authentication-and-authorization.md).
