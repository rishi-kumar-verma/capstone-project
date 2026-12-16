# web-hydra: the website

What people see in the browser: sign-in, transactions and their timelines, the dashboard, agents, listings, the
audit log and the system status page. It is a React app. It only shows what the signed-in person may do; the
gateway makes the real decision.

## Where to start reading

| Open | To see |
|---|---|
| [`src/App.tsx`](src/App.tsx) | Every page and its address |
| [`src/pages`](src/pages) | One file per page, with its test next to it |
| [`src/components`](src/components) | Parts shared by the pages: layout, timeline, forms, badges |
| [`src/api.ts`](src/api.ts) | Every request the website makes |
| [`src/store/session.ts`](src/store/session.ts) | Who is signed in and what they may do |

## Run and test it

From the repository root, with the stack running:

```sh
npm run dev                                     # http://127.0.0.1:5173, updates as you edit
npx turbo run test --filter=@brokerflow/web-hydra
```

In the stack, the web server serves the built website: `podman compose up -d --build --wait web-server`.

## Talks to

- **Calls:** only the [web server](../web-server), under `/bff`.
- **Contract:** the data types in [`contracts/api`](../../contracts/api).
