# tests: tests of the whole system

Each service has its own tests next to its code. The tests here check that the parts work together.

| Folder | What it checks | Run it from the repository root |
|---|---|---|
| [`contract`](contract) | That a contract change breaks nobody, and that each service answers every call it promises | `npm run test:contract` |
| [`integration`](integration) | The gateway and web server, through real requests | `npm run test:integration` |
| [`cypress`](cypress) | The website, by clicking through it in a browser | `npm run e2e -w @brokerflow/tests-cypress` |

All three need the stack: `podman compose up -d --wait`. Before the first Cypress run, also run `npx cypress install`.

The integration and Cypress tests add records to the running stack. `npm run stack:reset` clears them, along with
**everything else** in its database.

## Where to start reading

| Open | To see |
|---|---|
| [`cypress/cypress/e2e/listing-to-transaction.cy.ts`](cypress/cypress/e2e/listing-to-transaction.cy.ts) | The main story: from a listing to an open transaction |
| [`cypress/cypress/e2e/partner-tasks-and-closing.cy.ts`](cypress/cypress/e2e/partner-tasks-and-closing.cy.ts) | How the story ends: a partner's task, then the closed sale |
| [`integration/src/transactions.test.ts`](integration/src/transactions.test.ts) | The same area, without a browser |
| [`contract/src/conformance.test.ts`](contract/src/conformance.test.ts) | How every promised call is tried |
