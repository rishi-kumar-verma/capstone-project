# security: passwords, tokens and permissions

A library, not a running program: the gateway and the web server use it. It decides what each role may do,
creates and checks sign-in tokens, and checks passwords. It also stops the two of them from starting in production
with the development secrets.

## Where to start reading

| Open | To see |
|---|---|
| [`src/permissions.json`](src/permissions.json) | **What each role may do.** Change permissions here |
| [`src/permissions.ts`](src/permissions.ts) | How that table is applied |
| [`src/access-tokens.ts`](src/access-tokens.ts) | Short-lived tokens that prove who is asking |
| [`src/refresh-tokens.ts`](src/refresh-tokens.ts) | Longer-lived tokens that renew them |
| [`src/passwords.ts`](src/passwords.ts) | Checking passwords |
| [`src/dev-secrets.ts`](src/dev-secrets.ts) | The guard against development secrets in production |

## Run and test it

It has nothing to start. From the repository root:

```sh
npx turbo run test --filter=@brokerflow/security  # its tests (Podman must be running)
```

This is critical code, so its tests must cover 90% of it.

## Talks to

- **Used by:** the [gateway](../gateway) and the [web server](../../apps/web-server).
- **Calls:** Redis, to remember refresh tokens.
- **Why it works this way:** [ADR-004](../../docs/adr/ADR-004-authentication-and-authorization.md).
