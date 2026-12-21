# tools: helper scripts

You rarely run these by hand: the `npm run` commands and CI use them. Run them from the repository root.

| Script | What it does | Usual command |
|---|---|---|
| [`codegen.mjs`](codegen.mjs) | Generates code from the contracts | `npm run codegen` |
| [`make-env.mjs`](make-env.mjs) | Writes a `.env` with random passwords, if there is none | `npm run env:generate` |
| [`local.mjs`](local.mjs) | Runs the app without containers, with [`local-config.mjs`](local-config.mjs) and [`local-run.mjs`](local-run.mjs) | `npm run local:setup` once, then `npm run local` |
| [`build-images.mjs`](build-images.mjs) | Builds the container images without starting them | `node tools/build-images.mjs` |
| [`validate-descriptors.mjs`](validate-descriptors.mjs) | Checks every `service.yaml` | `npm run validate:descriptors` |
| [`go-coverage-gate.mjs`](go-coverage-gate.mjs) | Fails if too little Go code is tested | part of `npm test` |
| [`gofmt-check.mjs`](gofmt-check.mjs) | Fails if Go code is not formatted | part of `npm run lint` |

Files ending in `.test.mjs` are tests; run them with `npm run test:tools`. Two of them check the project rather than a
script: [`base-images.test.mjs`](base-images.test.mjs) (every image comes from Docker Hub) and
[`healthchecks.test.mjs`](healthchecks.test.mjs) (every health check works on each container engine).

[`thrift`](thrift) holds the container that `codegen.mjs` runs.
