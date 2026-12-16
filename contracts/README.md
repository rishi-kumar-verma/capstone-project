# contracts: how the parts talk to each other

The agreed calls and data, written down once so that every part uses the same ones.

| Folder | What it is | Edit it? |
|---|---|---|
| [`thrift`](thrift) | The calls each service answers, one file per service | **Yes** |
| [`api`](api) | The JSON data that the gateway, web server and website share | **Yes** |
| [`go`](go), [`node`](node), [`python`](python) | Code for each language, generated from `thrift` | No |
| [`json`](json) | The same contracts as JSON, for the contract tests, generated from `thrift` | No |

Don't edit the generated folders: the next generation overwrites them, and CI fails if they don't match `thrift`.

## Changing what a service can do

1. Edit its file in [`thrift`](thrift).
2. Run `npm run codegen` from the repository root (Podman must be running). It updates the generated folders.
3. Write the new call in the [service](../services).
4. If the website needs it, add the JSON data to [`api/src`](api/src) and a route to the
   [gateway](../platform/gateway).
5. Run `npm run test:contract:static`. It fails if the change would break a program that uses the old contract.

## Test it

```sh
npx turbo run test --filter=@brokerflow/api-contracts
npm run test:contract:static
```

**Why it works this way:** [ADR-002](../docs/adr/ADR-002-thrift-contracts.md).
