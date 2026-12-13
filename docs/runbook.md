# Runbook: BrokerFlow Nexus on Podman

How to run, check and reset the local stack defined in `deploy/podman/compose.yaml`.

## Prerequisites

- Node.js 22+ with npm 10.
- Podman 5 with a running machine. On Windows and macOS:
  `podman machine init` once, then `podman machine start`.
- A compose provider for `podman compose`: Docker Compose v2+ or `podman-compose`.
  `podman compose version` prints the one Podman will use.

Go, Python and uv are needed only to run tests outside containers. The images build everything
themselves.

## First run

```sh
npm install
npm run stack:up
```

`npm run stack:up` does two things:

1. `npm run stack:env` creates `deploy/podman/.env` from `.env.example` and fills every password and
   secret with a random value. An existing `.env` is never changed. The file is git-ignored.
2. It runs `podman compose ... up -d --build --wait`, which builds eight images, starts them and
   returns once every container reports healthy (or fails after 7 minutes).

The first build pulls the base images and takes several minutes. Later builds use the cache.

| URL | What | Port setting in `.env` |
|---|---|---|
| http://127.0.0.1:8080 | Web app (served by the BFF) | `BFF_PORT` |
| http://127.0.0.1:8081/api/v3 | APIv3 gateway, for API testing | `GATEWAY_PORT` |
| `127.0.0.1:55432` | Postgres (`postgres` superuser; password in `.env`) | `POSTGRES_PORT` |

All three bind to IPv4 loopback only. Use `127.0.0.1` rather than `localhost`: `localhost` may
resolve to IPv6 `::1` first and reach another program listening on the same port. Service ports
(9101–9105) stay inside the compose network.

## Signing in

There is one demo user per SRS role. They all share the password stored as `DEMO_USER_PASSWORD`
in `deploy/podman/.env`.

| Username | Role | Can do |
|---|---|---|
| `coordinator` | Transaction coordinator | Create transactions, mark milestones done |
| `compliance` | Compliance reviewer | Read transactions |
| `finance` | Finance | Read transactions |
| `office` | Office manager | Read transactions |

## Everyday commands

| Command | Effect |
|---|---|
| `npm run stack:ps` | Containers and their health |
| `npm run stack:logs` | Follow all logs (JSON lines with `request_id`) |
| `npm run stack:up` | Rebuild what changed and restart it |
| `npm run stack:down` | Stop and remove containers; keeps the database volume |
| `npm run stack:reset` | Also deletes the database volume, so Postgres re-runs `init.sh` on next start |

To rebuild one service only:

```sh
podman compose -f deploy/podman/compose.yaml --env-file deploy/podman/.env up -d --build transaction-go
```

## Checking it works

```sh
npm run stack:ps                                   # every container "healthy"
curl -s http://127.0.0.1:8081/healthz          # {"status":"ok"}
```

Then sign in at http://127.0.0.1:8080 as `coordinator`, create a transaction and open it. The timeline
shows six milestones. **System** in the top bar shows the health of all five services.

## Database layout

`deploy/podman/postgres/init.sh` runs once on an empty volume. It creates one login role and one
schema per service (`transaction`, `compliance`, `partner`, `commission`, `backoffice`). Each role owns its schema,
has `search_path` set to it, and `PUBLIC` loses its default rights. Each service runs its own
migrations at startup.

If you change any `*_DB_PASSWORD` in `.env` after the first start, run `npm run stack:reset`; the
roles are only created on an empty volume.

## Telemetry

Every service, the gateway and the web server use OpenTelemetry. It is off until
`OTEL_EXPORTER_OTLP_ENDPOINT` is set; then traces and metrics go out over OTLP/HTTP, and every
JSON log line written inside a span carries its `trace_id` and `span_id`. Each process is named by
`OTEL_SERVICE_NAME` and tagged with `SERVICE_VERSION` and `APP_ENV`. Requests keep one
`X-Correlation-Id` from the browser to the database; it appears in logs as `correlation_id` and on
server spans as `brokerflow.correlation_id`.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `run npm run stack:env first` | `.env` is missing or a secret is empty. Run `npm run stack:env`, or fill the value. |
| `Cannot connect to Podman` | `podman machine start` |
| Port 8080, 8081 or 55432 already in use | Set `BFF_PORT`, `GATEWAY_PORT` or `POSTGRES_PORT` in `.env`, then `npm run stack:up`. |
| The page at `localhost:8080` is some other app | Another program listens on `[::]:8080`. Use http://127.0.0.1:8080 or change `BFF_PORT`. |
| A service keeps restarting | `podman logs brokerflow-<service>-1`. It waits 60 s for Postgres and exits on failed migrations. |
| Sign-in fails with the right password | `.env` changed after the gateway started: `npm run stack:up` again. |
| `password authentication failed` in service logs | A DB password changed after the first start: `npm run stack:reset`, then `npm run stack:up`. |
