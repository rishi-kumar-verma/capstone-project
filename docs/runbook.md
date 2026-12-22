# Runbook: BrokerFlow Nexus on Podman

How to run, check and reset the local stack defined in `compose.yaml` at the repository root.

## Prerequisites

- Node.js 22+ with npm 10.
- Podman 5 with a running machine. On Windows and macOS: `podman machine init` once, then
  `podman machine start`. Give it at least 4 CPUs and 6 GB of memory; the stack runs 15 containers.
- Docker Compose v2+ as the compose provider for `podman compose`. On Windows:
  `winget install Docker.DockerCompose` (the command-line tool only; Docker Desktop is not needed), then
  open a new terminal. `podman compose version` prints the provider Podman will use.
  The Python `podman-compose` cannot build this stack on Windows (see [Troubleshooting](#troubleshooting)).
- On Windows, a folder outside OneDrive, such as `C:\dev\capstone-project`. OneDrive would sync the tens of
  thousands of files in `node_modules`.

Go, Python and uv are needed only to run tests outside containers. The images build everything
themselves.

## First run

The doc's four commands, from the repository root:

```sh
cp .env.example .env            # dev-only settings; or `npm run env:generate` for random secrets
podman compose up -d --wait     # builds the 8 application images, starts 15 containers, waits for health
npm install
npm run dev                     # web-hydra with hot reload on http://127.0.0.1:5173
```

`.env` is git-ignored. Every value in `.env.example` that starts with `dev-only-` is a development
default published in this repository; with `APP_ENV=production` the gateway and the web server refuse
to start while any of them is still set, and name the variables. `npm run env:generate` writes `.env`
with random values instead, and never overwrites an existing file.

The first `up` pulls the base images and builds everything, which takes several minutes; later builds
use the cache.

Measured on 2026-12-13 from a fresh clone (Windows 11, Podman machine with 4 CPUs and 6 GB, the stack's
own images removed; base images such as `node:22` and the build caches were already present):
`podman compose up -d --wait` 8 min 16 s, `npm install` 3 min 19 s, `npm run dev` ready in 32 s,
about 12 minutes in all. A machine that has never pulled the base images needs a few minutes more.

`npm run stack:up` does the same as `podman compose up -d --build --wait` with a 10-minute limit,
rebuilding whatever changed.

## URLs

Every port binds to IPv4 loopback only. Use `127.0.0.1` rather than `localhost`: `localhost` may
resolve to IPv6 `::1` first and reach another program listening on the same port. Each port can be
changed in `.env`.

| URL | What | Setting |
|---|---|---|
| http://127.0.0.1:8080 | Web app, served by the web server (BFF) | `WEB_PORT` |
| http://127.0.0.1:5173 | Web app from `npm run dev`; proxies `/bff` to `WEB_PORT` | |
| http://127.0.0.1:8081/api/v3 | Gateway (REST), for API testing | `GATEWAY_PORT` |
| http://127.0.0.1:3000 | Grafana: the **BrokerFlow services** dashboard (anonymous read-only; `admin` / `GRAFANA_ADMIN_PASSWORD` to edit) | `GRAFANA_PORT` |
| http://127.0.0.1:16686 | Jaeger: traces | `JAEGER_PORT` |
| http://127.0.0.1:9090 | Prometheus: metrics | `PROMETHEUS_PORT` |
| http://127.0.0.1:9001 | MinIO console (`MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`) | `MINIO_CONSOLE_PORT` |
| `127.0.0.1:55432` | Postgres (`postgres` / `POSTGRES_PASSWORD`) | `POSTGRES_PORT` |

The six domain services (ports 9101–9106), Redis, the MinIO API and the OpenTelemetry Collector stay
inside the compose network.

## Signing in

There is one demo user per role. They all share the password stored as `DEMO_USER_PASSWORD` in `.env`.

| Username | Role | Can do |
|---|---|---|
| `coordinator` | Transaction coordinator | Read all transactions, open transactions (also from accepted offers), complete milestones and close the sale; upload documents, generate the checklist, record signatures; assign and update partner tasks; read listings |
| `agent` | Agent | Read and open only transactions that name them as buyer's or listing agent, and upload their documents; register, publish and take offers on their own listings; see the commission on their own listings' sales |
| `compliance` | Compliance reviewer | Read all transactions; accept or reject documents and approve the file (Compliance reviews); Audit log |
| `finance` | Finance | Read all transactions; calculate commissions, submit them for approval, generate payouts and mark them paid (Commissions) |
| `office` | Office manager | Read all transactions; onboard agents and correct licenses; all listings; Partner tasks; System status |
| `broker` | Managing broker | Read all transactions; verify or reject licenses; all listings; Partner tasks; approve or reject commissions, add commission plans; System status; Audit log |
| `admin` | Administrator | Read all transactions, agents and listings; Partner tasks; Commissions; System status; Audit log |

The matrix lives in `platform/security/src/permissions.json`; the gateway enforces it.

## Everyday commands

| Command | Effect |
|---|---|
| `npm run stack:ps` | Containers and their health |
| `npm run stack:logs` | Follow all logs (JSON lines with `trace_id`, `span_id` and `correlation_id`) |
| `npm run stack:up` | Rebuild what changed and restart it |
| `npm run stack:down` | Stop and remove containers; keeps the volumes (Postgres, Redis, MinIO) |
| `npm run stack:reset` | Also deletes the volumes, so Postgres re-runs `init.sh` on the next start |
| `npm run test:integration` | API tests against the running stack (gateway, web server, Jaeger) |
| `npm run test:contract` | IDL compatibility, then every Thrift function called inside the compose network |

To rebuild one service only: `podman compose up -d --build --wait transaction-go`.

## Checking it works

```sh
npm run stack:ps                          # 15 containers up, minio-init exited (0)
curl -s http://127.0.0.1:8081/healthz     # {"status":"ok"}
npm run test:integration                  # 282 tests
```

Then sign in at http://127.0.0.1:8080 as `coordinator`, open a transaction and look at it. The timeline
shows six milestones; **Dashboard** charts transactions by status and milestones by health; **System**
(office manager, broker, admin) shows the health of all six services. A transaction's **Activity** section
lists who did what to it; compliance, broker and admin also see **Audit log**.

## Demo: steps 1–7

From agent onboarding to an open transaction. Sign in at http://127.0.0.1:8080; each step names the user.

1. **`office`**, Agents → **Onboard agent**: Riley Agent, `agent@brokerflow.example`, Downtown, license `TX` / `TX-0600001` with a future expiry. Riley is Onboarding with a Pending license.
2. **`broker`**, Agents → Riley → **Verify**. Riley is Active. To show the other path, reject with a reason first. The office manager then sees **Correct license**, and the corrected license comes back to the broker as Pending.
3. **`agent`**, Listings → **Register property**. The listing agent is fixed to Riley. The listing is a Draft.
4. **`agent`**, the listing → **Publish**. While Riley's license is not verified, the page says why it can't be published, and nothing changes.
5. **`agent`**, the listing → **Record offer**, twice.
6. **`agent`**, **Accept** one offer. The listing is Under contract and the other offer is Rejected ("Another offer was accepted").
7. **`coordinator`**, Transactions → **Ready to open** → **Open transaction**. Choose a closing date at least 14 days after acceptance. The transaction opens with six milestones and the buyer, seller and listing agent. Riley sees it under their own scope.

Every step is in **Audit log** (`broker`, `compliance`, `admin`): agent onboarded, license verified, property registered, listing published, offers recorded and accepted, transaction opened.

If publishing or opening says "Can't reach backoffice-go (or property-go) right now", that service is down:
check `npm run stack:ps` and `podman compose logs backoffice-go`. Nothing was changed; try again once it is
healthy.

Over the API, with a token from `POST /api/v3/auth/login`:

| Step | Call |
|---|---|
| 1 | `POST /api/v3/agents` `{ name, email, officeId, license: { state, number, expiresOn } }` (`GET /api/v3/offices` for ids) |
| 2 | `POST /api/v3/agents/{id}/license/verify`, or `.../reject` `{ reason }`; `PUT /api/v3/agents/{id}/license` to correct |
| 3 | `POST /api/v3/listings` `{ address, city, state, postalCode, type, sellerName, listPrice, agentEmail, ... }` |
| 4 | `POST /api/v3/listings/{id}/publish` |
| 5 | `POST /api/v3/listings/{id}/offers` `{ buyerName, buyerEmail?, amount }` (whole dollars) |
| 6 | `POST /api/v3/offers/{id}/accept`, or `.../reject` `{ reason? }` |
| 7 | `GET /api/v3/offers/ready-to-open`, then `POST /api/v3/transactions/from-offer` `{ offerId, closingDate }` |

## Demo: step 9

Tasks for outside partners, on any active transaction, such as the one from step 7. Partners don't sign in: the
coordinator records how their work goes.

9. **`coordinator`**, the transaction → **Partner tasks** → **Assign task**. Choose the partner type, which fills in what to do and the time allowed, add the company, then **Assign**. The task is Assigned, and On track or Due soon (24 hours or less left). Then:
   - **Blocked**, with a note that says what is blocking it. **Escalate** also needs a note.
   - **Start** once the work goes on.
   - **Mark done**. Done is final. To show the refusal in step 14, leave one task open for now.

**Partner tasks** in the sidebar (`coordinator`, `office`, `broker`, `admin`) lists the open tasks of every transaction,
soonest due first, with filters for the partner type and the health.

Each change is in the transaction's **Activity** within about a second, and in **Audit log**. If assigning says "Can't
reach transaction-go right now. Try again.", that service is down; nothing was saved.

Over the API:

| To | Call |
|---|---|
| Assign | `POST /api/v3/transactions/{id}/partner-tasks` `{ partnerType, title, company, slaHours }` (1 to 2,160 hours) |
| Update | `POST /api/v3/transactions/{id}/partner-tasks/{taskId}/status` `{ status, note? }` |
| Read one transaction's tasks | `GET /api/v3/transactions/{id}/partner-tasks` |
| Read all open tasks | `GET /api/v3/partner-tasks?partnerType=&health=` (leave out a filter you don't use) |

Partner types: `escrow`, `title`, `mortgage`, `inspection`, `appraisal`. Statuses: `in_progress`, `blocked`,
`escalated`, `done`. Health: `overdue`, `due_soon`, `on_track`.

## Demo: steps 10–13

From documents to an approved compliance file, on any active transaction, such as the one from step 7. Have seven
small PDF, PNG or JPEG files ready: one for each of the six items and a corrected one. Uploading the same file
twice on one item adds nothing.

10. **`coordinator`** (or `agent`, on their own transaction), the transaction → **Documents & compliance** → **Upload** on each of the six items.
11. **`coordinator`**, **Generate checklist**. Each item now shows its status. Steps 10 and 11 work in either order.
12. **`coordinator`**, **Send for signature** on the purchase agreement, the seller's disclosure and the closing disclosure, then **Record signature** for each signer. The signatures are recorded by hand: there is no e-sign provider behind them. All six items are Ready for review.
13. **`compliance`**, **Compliance reviews** → the transaction:
    - **Open** a document, then **Reject** it with a reason, such as the loan approval with "Wrong lender".
    - **`coordinator`**, **Upload new version** on that item.
    - **`compliance`**, **Accept** all six, then **Approve file** and confirm with **Yes, approve file**. Approval is final: the documents still open, and nothing about them can change.

Refusals to show, each at its own moment:

- Sign in as `agent` and open a transaction that isn't theirs: not found. Any time.
- At step 10, upload a text file renamed to `.pdf`: "Upload a PDF, PNG or JPEG file."
- In step 13, after the rejection and before the new version, upload the rejected file again: "This is the file that
  was rejected. Upload a corrected one." Once the corrected file is the latest version, the same bytes are just
  another version, and after the approval every change is refused because the file is approved.

Every step is in the transaction's **Activity** at once, and in **Audit log**.

Over the API:

| Step | Call |
|---|---|
| 10 | `POST /api/v3/transactions/{id}/documents?item=loan_approval`, the file as the body, its type as `Content-Type` and its percent-encoded name in `X-File-Name` |
| 11 | `POST /api/v3/transactions/{id}/checklist` |
| 12 | `POST /api/v3/transactions/{id}/documents/{documentId}/signatures`, then `POST /api/v3/transactions/{id}/signers/{signerId}/sign` |
| 13 | `GET /api/v3/compliance/files?state=needs_review`; `GET .../documents/{documentId}/content`; `POST .../documents/{documentId}/review` `{ decision: "accepted" }` or `{ decision: "rejected", reason }`; `POST .../checklist/approve` |

Items: `purchase_agreement`, `seller_disclosure`, `inspection_report`, `appraisal_report`, `loan_approval`,
`closing_disclosure`. `GET /api/v3/transactions/{id}/documents` shows the whole file, with its document and signer
ids; every change answers with the same.

## Demo: step 14

Closing the sale, on the transaction from steps 7 to 13. **Ready to close** on its page shows what is still missing.

14. **`coordinator`**, the transaction:
    - **Mark done** on the five milestones before Closing.
    - **Mark done** on Closing while a partner task is open. It is refused: "Closing needs 1 partner task done: …", with the task and its company. Without an approved file it also names the compliance file.
    - Other refusals: "The listing can't be marked sold: …", with property-go's reason, and "The transaction changed while it was being closed. Try again.", when someone completed the last other milestone at the same moment. Try again.
    - **Mark done** on the last partner task. **Ready to close** now shows that everything is done.
    - **Mark done** on Closing. The transaction is Closed, and its listing (**Listings**) is Sold.

After that no partner task can be assigned.

The milestones are in the transaction's **Activity**. **Audit log** also has "Listing sold".

Over the API:

| To | Call |
|---|---|
| See what is missing | `GET /api/v3/transactions/{id}/closing-readiness` |
| Complete a milestone | `POST /api/v3/transactions/{id}/milestones/{milestoneId}/complete` `{ evidence? }` |

- **"Can't reach compliance-node (or partner-python, or property-go) right now. Try again."** Closing asks these
  services ([ADR-013](adr/ADR-013-closing-a-sale.md)). The sale is still open. Complete Closing again once the service is
  healthy.
- **The listing is Sold but the transaction is still Active.** Closing stopped half-way. Complete it again: marking the
  listing sold twice changes nothing.

## Demo: steps 15–17

Commission and payouts, on the transaction closed in step 14 ([ADR-014](adr/ADR-014-commission-and-payouts.md)).
A closed transaction's page has a **Commission** section. **Commissions** and **Commission plans** are in the menu
for `finance`, `broker`, `admin` and `agent`.

15. **`finance`**, the transaction → **Commission**:
    - Choose the **Plan** (Standard 70/30), type the **Rate (%)**, for example 3, and, if a referral is owed, who it
      is in **Referred by (optional)**. **Calculate**. The breakdown shows the gross, the referral, the agent's share
      less the brokerage fee, and the brokerage's share. The commission is a Draft; **Recalculate** changes it.
    - **Submit for approval**. It is Waiting for approval.
16. **`broker`**, **Commissions** → the row, which opens the transaction → **Approve**. Or **Reject** with a
    reason; Finance then calculates again, and the rejected one stays in the list. Whoever prepared a commission
    can never approve it.
17. **`finance`**, **Generate payouts**: one for the agent and one for the referral, if any. **Mark paid** on each.
    When all are paid, the commission is Paid. No money moves: this is a mock.

`agent` sees the commission on their own transactions, read only. On **Commission plans**, `broker` can **Add plan**.

The steps are in the transaction's **Activity**.

Over the API:

| To | Call |
|---|---|
| List the plans, or add one | `GET` / `POST /api/v3/commission-plans` |
| List commissions | `GET /api/v3/commissions?status=` |
| See or calculate a transaction's commission | `GET` / `POST /api/v3/transactions/{id}/commission` `{ planId, rateBps, referralPayee? }` |
| Submit, approve or reject | `POST /api/v3/transactions/{id}/commission/submit` (`/approve`, `/reject` `{ reason }`) |
| Generate payouts, mark one paid | `POST /api/v3/transactions/{id}/commission/payouts`, `POST …/payouts/{payoutId}/paid` |

- **"Commission can be worked out only after the sale closes."** Complete Closing first (step 14).
- **"This transaction wasn't opened from an offer, so it has no sale price."** Only a transaction opened from an
  accepted offer has a commission; one typed in by hand has none.
- **"Can't reach transaction-go (or property-go) right now. Try again."** Calculating reads the sale and its offer.
  Nothing was saved. Calculate again once the service is healthy.

## Documents

Files are in MinIO, in the bucket `brokerflow-documents`, as `transactions/<transaction id>/<document id>`. Everything
about them (names, versions, signatures, reviews) is in the `compliance` schema (ADR-011). Back up or restore the two
together: a row without its object can't be opened.

- **"Can't reach document storage right now. Try again."** MinIO is down or unreachable. Uploads and opening a document wait for
  it. The checklist, signatures and reviews keep working. Check `podman compose ps minio` and
  `podman compose logs minio`; start it with `podman compose up -d --wait minio`. Nothing was saved, so upload again.
- **"Can't reach transaction-go right now. Try again."** Every change asks transaction-go about the transaction
  first. Reading the documents waits for it too.
- **"Documents aren't available right now"** on the transaction page: compliance-node is down. The rest of the page
  works.
- **`could not remove an unused object`** in compliance-node's log: an upload was refused or added nothing (the same
  file again), and MinIO didn't answer when its file was removed again. The object named there belongs to no document,
  and can be deleted in the MinIO console.
- **`could not tell whether a document was saved`** in compliance-node's log: the database stopped answering while an
  upload was being saved, so nobody knows whether its row exists. The object stays in MinIO, and the line's `object`
  field has its key (`transactions/<transaction id>/<document id>`). If the document isn't on the transaction page, the
  object belongs to no document and can be deleted in the MinIO console.
- **`database connection lost`** in the log of compliance-node or commission-node (the Node services with a
  database): Postgres closed an idle or busy connection. The service stays up and connects again by itself; a request
  that was running on that connection fails, and can be repeated.

## Database layout

`deploy/podman/postgres/init.sh` runs once on an empty volume. It creates one login role and one
schema per service (`transactions`, `compliance`, `property`, `partner`, `commission`, `backoffice`).
Each role owns its schema, has `search_path` set to it, and `PUBLIC` loses its default rights. Each
service runs its own migrations at startup.

If you change any `*_DB_PASSWORD` in `.env` after the first start, run `npm run stack:reset`; the roles
are only created on an empty volume.

## Telemetry

Every service, the gateway and the web server use OpenTelemetry and send traces and metrics over
OTLP/HTTP to the Collector (`deploy/podman/otel-collector.yaml`). The Collector sends traces to Jaeger
and exposes metrics for Prometheus (`deploy/podman/prometheus.yml`), which Grafana charts
(`deploy/podman/grafana/`). Each process is named by `OTEL_SERVICE_NAME` and tagged with
`SERVICE_VERSION` and `APP_ENV`; these become the `service_name`, `service_version` and
`deployment_environment` labels in Prometheus. Liveness and readiness probes are not traced.

Requests keep one `X-Correlation-Id` from the browser to the database. It appears in logs as
`correlation_id` and on server spans as `brokerflow.correlation_id`, so in Jaeger: service
`web-server`, tag `brokerflow.correlation_id=<id>`.

## Audit trail

Every change and sign-in ends up in `compliance.audit_events` (ADR-009). The table is append-only:
UPDATE, DELETE and TRUNCATE fail, even for its owner.

- **Where events come from.** transaction-go, backoffice-go, property-go, partner-python and commission-node each
  write a change's event to their own `audit_outbox` table (in their own schema) in the same database transaction,
  and their relays hand the events to compliance-node within about a second. compliance-node's own changes
  (documents, signatures, reviews) go straight into the table, in the same database transaction. The gateway sends
  sign-ins, refreshes, sign-outs, refused requests and failed changes itself.
- **Reading the trail.** In the app: a transaction's **Activity** section, or **Audit log** in the
  sidebar (compliance, broker, admin). Over the API: `GET /api/v3/transactions/{id}/activity` and
  `GET /api/v3/audit?actor=&action=&outcome=&from=&to=` (dates are UTC days; `to` includes its day).
- **Grafana, "Audit trail" row.** *Audit outbox*: events waiting (spikes briefly, then 0) and events
  compliance-node rejected (stays 0). *Audit delivery problems*: relay errors and gateway drops (both 0).
- **The backlog keeps growing.** compliance-node is down or unreachable. Check `npm run stack:ps` and
  `podman compose logs compliance-node`; each service's relay logs `audit relay failed` with the cause.
  Changes keep working, and the backlog drains by itself once compliance-node is back.
- **Rejected events.** List them with
  `podman compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d brokerflow -c "SELECT event_id, action, error FROM transactions.audit_outbox WHERE failed_at IS NOT NULL"'`
  (use `backoffice.audit_outbox`, `property.audit_outbox`, `partner.audit_outbox` or `commission.audit_outbox` for
  those services).
  The error names the bad field. Fix the code that recorded the event; to send the rows again, set
  their `failed_at` back to NULL.
- **Gateway drops.** Each one is logged at error level as `audit event dropped`, with the event and the
  reason (queue full, rejected, or not sent before shutdown): `podman compose logs gateway | grep "audit event dropped"`.

## Tests that start containers (Testcontainers)

`npm test` starts throwaway Postgres, Redis and MinIO containers for the database, session and storage
tests, so the Podman machine must be running. To skip them, set `SKIP_CONTAINER_TESTS=true`; the
coverage gates then leave out the files only those tests reach. CI always runs them.

On Windows and macOS, Testcontainers talks to the Podman machine through the Docker-compatible API
(on Windows the `docker_engine` named pipe, which Podman's machine serves). Ryuk, Testcontainers'
reaper, needs Docker's bridge network, which rootless Podman lacks, so the kits turn it off unless
`TESTCONTAINERS_RYUK_DISABLED` is set (CI sets it to `false`). Each helper removes its container when
the test ends; a run that is killed can leave some behind:

```sh
podman ps -a --filter label=org.testcontainers=true    # leftovers from killed test runs
podman rm -f -v <id>                                   # remove one, with its anonymous volumes
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `copy .env.example to .env first` | There is no `.env` at the repository root: `cp .env.example .env`. |
| `Cannot connect to Podman` | `podman machine start` |
| `no Containerfile or Dockerfile specified or found in context directory` | The provider is `podman-compose`, which on Windows takes `C:\...` for a git URL and ignores `dockerfile:` (seen in 1.6.0). Install Docker Compose (see [Prerequisites](#prerequisites)), or build without compose: `npm install`, then `node tools/build-images.mjs`, then `podman compose up -d` without `--wait`: `podman-compose` would wait forever for `minio-init`, which exits once its work is done. |
| `x509: certificate signed by unknown authority` while pulling or building | A company network is re-signing HTTPS traffic. See [Company networks](#company-networks). |
| A port is already in use (for example Grafana's 3000) | Change that port in `.env` (`GRAFANA_PORT=3001`), then `podman compose up -d --wait`. |
| The page at `localhost:8080` is some other app | Another program listens on `[::]:8080`. Use http://127.0.0.1:8080 or change `WEB_PORT`. |
| `input/output error` reading a config file (Prometheus, Collector, Grafana) on Windows | The project is too many folders deep: WSL cannot give non-root containers a file more than 16 levels below `C:\`. Move it to at most 10 levels, such as `C:\dev\capstone-project`. |
| A service keeps restarting | `podman logs brokerflow-<service>-1`. Services wait 60 s for Postgres and exit on failed migrations. |
| `compliance-node` never starts | It waits for `minio-init` to create the documents bucket: `podman logs brokerflow-minio-init-1`. |
| Sign-in fails with the right password | `.env` changed after the gateway started: `npm run stack:up` again. |
| `password authentication failed` in service logs | A DB password changed after the first start: `npm run stack:reset`, then `npm run stack:up`. |
| `deploy/podman/.env` from an older checkout | No longer read. Copy any values you want into the root `.env`, then delete it. |
| No traces in Jaeger | `podman logs brokerflow-otel-collector-1`; the Collector starts once Jaeger is healthy. |

## Company networks

Some company networks decrypt HTTPS and re-sign it with their own root certificate. Windows trusts that
certificate, but the Podman machine (a Linux VM) does not, so pulls fail with
`x509: certificate signed by unknown authority`. This PowerShell lists who signed each site the setup uses:

```powershell
foreach ($h in 'registry-1.docker.io','registry.npmjs.org','proxy.golang.org','pypi.org') { $c = New-Object Net.Sockets.TcpClient($h, 443); $s = New-Object Net.Security.SslStream($c.GetStream(), $false, { $true }); $s.AuthenticateAsClient($h); '{0,-24} {1}' -f $h, $s.RemoteCertificate.Issuer; $c.Close() }
```

A line naming your company or a security product (Zscaler, Netskope, Palo Alto, ...) is a re-signed site.

- **`registry-1.docker.io`** (every image comes from Docker Hub): give the Podman machine the company's root
  certificate. Ask IT for it as a `.crt` (PEM) file, then:

  ```powershell
  Get-Content company-root.crt | podman machine ssh "sudo tee /etc/pki/ca-trust/source/anchors/company-root.crt"
  podman machine ssh "sudo update-ca-trust"
  ```

- **`registry.npmjs.org`, `proxy.golang.org`, `pypi.org`** (downloads inside the image builds): the build
  containers do not use the machine's certificates, so the step above is not enough. Ask IT to exempt these
  sites, or build on another network.

Do not turn certificate checks off instead (`--tls-verify=false`, `strict-ssl=false`).
