# Running the app without containers: design

- **Status:** Approved in conversation, 2026-12-18; an experiment on branch `experiment/run-without-containers`
- **Scope:** how the app is started on a developer's computer. No feature changes.

## 1. Goal

Run the whole app on one Windows computer with no container and no Podman:

```sh
npm run local:setup   # once per computer
npm run local         # each time; Ctrl+C stops everything
```

The container setup (`npm run stack:up`, `compose.yaml`) keeps working exactly as before. Both ways stay available.

## 2. What runs, and where

The eight application processes run as normal programs, bound to `127.0.0.1` only, on the ports they use in
containers:

| Process | Language | Port |
|---|---|---|
| web-server, serving the built React app (`apps/web-hydra/dist`) | Node.js | 8080 |
| gateway | Node.js | 8081 |
| transaction-go | Go | 9101 |
| compliance-node | Node.js | 9102 |
| partner-python | Python | 9103 |
| commission-node | Node.js | 9104 |
| backoffice-go | Go | 9105 |
| property-go | Go | 9106 |

The supporting containers are replaced or left out:

| Container | Without containers |
|---|---|
| postgres | The installed Postgres (15 or later), on `127.0.0.1:5432`, in a database named `brokerflow` |
| redis | Left out. The web server keeps sessions and the gateway keeps refresh tokens in memory, as both already do without `REDIS_URL`. Signing in again is needed after a restart. |
| minio, minio-init | Left out. compliance-node keeps documents in a folder, `.local/documents` (section 4). |
| otel-collector, jaeger, prometheus, grafana | Left out. Without `OTEL_EXPORTER_OTLP_ENDPOINT` every service already runs without telemetry. |

The local database is separate from the container's, which stays in its volume on port 55432. Each service applies
its own migrations when it starts, as it does now. The app's containers and CI use Postgres 16. The migrations use
nothing newer than 15, so local runs accept 15 or later.

## 3. Settings

Everything comes from the existing `.env` at the repository root: the six role passwords, `JWT_SECRET`,
`SESSION_SECRET` and `DEMO_USER_PASSWORD`. There is nothing new to fill in.

The launcher works out the rest for each process: `PORT`, `HOST=127.0.0.1`, `DATABASE_URL` with that service's
role, the other services' addresses (`*_URL`), `GATEWAY_URL`, `WEB_DIST`, `COOKIE_SECURE=false`,
`DOCUMENTS_DIR`, and `APP_ENV=development`. Development is the only mode in which the services accept running
without Redis. `PGHOST` and `PGPORT`, if set, override `127.0.0.1:5432`.

## 4. Code changes in the services

Both are off unless their setting is given, so containers behave exactly as today.

1. **A folder store in compliance-node.**
   - It sits behind the existing `DocumentStorage` interface (`check`, `put`, `get`, `remove`), in a new file
     next to `storage.ts`. `main.ts` uses it when `DOCUMENTS_DIR` is set, and MinIO otherwise.
   - An object key such as `transactions/<id>/<documentId>` becomes a path under the folder. A key with an
     empty part, `.`, `..`, a backslash or a colon is refused, so nothing is written outside the folder.
   - `put` writes to a temporary file and then renames it, so a half-written file is never read.
   - `get` of a missing key rejects, as MinIO's does.
   - `check` passes when the folder exists and can be written to. The launcher creates it.
   - The file's type isn't stored, because downloads take it from the document's row.
2. **A `HOST` setting** in the Node kit's `listen` (used by all five Node processes), the Go kit's `Run`, and
   partner-python's `main`. When it's
   set, the service listens there only; without it, on all interfaces, as now. Locally this avoids a Windows
   firewall prompt for each program and leaves the network out. On this computer another program owns `[::]:8080`,
   so without it the web server couldn't start at all.

## 5. The launcher (`tools/local.mjs`)

Plain Node, with no new packages.

### `npm run local:setup`, once per computer

- Checks that `psql` is on the PATH, and that the server is version 15 or later.
- Connects as `postgres` (or `PGUSER`); psql asks for the password itself. The launcher never reads it.
- Creates the `brokerflow` database if it is missing.
- Does what `deploy/podman/postgres/init.sh` does: it revokes PUBLIC's rights, then for each of the six services
  ensures a login role, its schema, `CONNECT` on the database and its `search_path`.
- Sets each role's password from `.env` each time.
- Running it again changes nothing, except a password that has changed in `.env`.

### `npm run local`, each time

1. **Checks**, each failing with one clear message:
   - `.env` exists;
   - the database can be reached as the `transactions` role, or else it says to run `npm run local:setup`;
   - ports 8080, 8081 and 9101–9106 are free on `127.0.0.1`.
2. **Builds:**
   - `npm run build` for the Node services and the React app; Turbo caches it;
   - `go build` of the three Go services into `.local/bin/`;
   - the Python service runs through `uv` from the workspace, as in development now.
3. **Starts in layers.**
   - The six domain services start together. Then the gateway starts, then the web server.
   - Each layer waits up to 60 s for every one of its services to answer `GET /readyz` with 200.
   - If one doesn't, the launcher prints that service's last 20 log lines, stops everything and exits with 1.
4. **Logs.** Every line is prefixed with its service's name in that service's colour, and also written to
   `.local/logs/<service>.log`. Each start replaces the old log.
5. **When everything is ready**, it prints the address, `http://127.0.0.1:8080`, and that the demo users'
   password is `DEMO_USER_PASSWORD` in `.env`.
6. **Stopping.**
   - Ctrl+C stops every process together with its child processes. On Windows that means `taskkill /T`, because
     `uv` and `npm` start children.
   - If a service exits by itself, the launcher names it, prints its last log lines and stops the rest. The app
     never runs half-started.

Everything it creates is under `.local/`: binaries, logs and documents. The branch adds `.local/` to `.gitignore`.

## 6. Testing

Tests come first, for each piece:

- **Folder store:**
  - writing, reading and removing a file, and the check;
  - a missing key is refused;
  - keys that would leave the folder are refused;
  - `main.ts` picks the folder store when `DOCUMENTS_DIR` is set, and MinIO when it isn't.
- **`HOST` setting:** in each of the three kits, the service binds to the given address, and keeps today's
  behaviour without it.
- **Launcher** (`tools/local.test.mjs`, run by `npm run test:tools`):
  - reading `.env`;
  - each service's settings;
  - the layers;
  - the setup SQL, including that a second run changes nothing;
  - the log prefix;
  - with small stand-in processes: waiting for readiness, a service that never gets ready, and a crash that stops
    the others.
- **On this computer:**
  1. The user runs `npm run local:setup`, because it needs the Postgres superuser password.
  2. Then `npm run local`, the integration tests against it (`STACK_URL=http://127.0.0.1:8081`) and Cypress,
     which includes uploading and downloading documents through the folder.
  3. The integration tests that read traces from Jaeger are expected to fail, since tracing is off. They are left
     out of that run and reported; they are not changed.
  4. `npm test`, lint, and the container stack's integration tests, to show nothing changed for containers.

## 7. Documentation

- A **"Running without containers"** section in the README: what is needed (Node 22, Go, `uv`, Postgres 15 or
  later with `psql` on the PATH), the two commands, and what is left out.
- **ADR-012**, recording the decision and what local runs lack: Redis, MinIO, telemetry, and Postgres 16.

## 8. Out of scope

- Restarting a service when its code changes. Stop the launcher and start it again instead.
- Redis, MinIO or telemetry without containers.
- Installing Postgres. The README says what another computer, such as the company laptop, needs.
- Linux and macOS. The launcher is plain Node and should work there, but it is tested on Windows only.
- Running only some of the services.
