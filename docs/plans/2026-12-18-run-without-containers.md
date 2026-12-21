# Running the app without containers: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run local:setup` once, then `npm run local`, runs all eight BrokerFlow processes on this Windows computer with no container and no Podman.

**Architecture:** Two small service changes, both off unless their setting is given: a `HOST` setting in the three
service kits (Node, Go, Python), and a folder document store in compliance-node chosen by `DOCUMENTS_DIR`. A
plain-Node launcher in `tools/` (three files: pure settings, process supervision, CLI) prepares the installed
Postgres once, then builds, starts the services in three layers, waits for `/readyz`, prefixes their logs and stops
them all together.

**Tech Stack:** Node 22 (`node:test`, `node:child_process`), TypeScript 6 + Jest (ts-jest ESM), Go 1.27, Python 3.12 + pytest via `uv`, psql 15.

**Spec:** [docs/plans/2026-12-18-run-without-containers-design.md](2026-12-18-run-without-containers-design.md)

## Global Constraints

- Work only in the worktree `C:\Users\rishi\Documents\claude\capstone-project\.claude\worktrees\run-without-containers`, branch `experiment/run-without-containers`. Stage files by explicit path. Never `git stash`.
- No new npm, Go or Python packages.
- Both service changes are off unless their setting is set: without `HOST` a service listens on every interface, as now; without `DOCUMENTS_DIR` compliance-node uses MinIO, as now. Containers behave exactly as today.
- Every local process listens on `127.0.0.1` only.
- Ports: domain services 9101–9106 as in containers; the gateway and the web server use `GATEWAY_PORT` and `WEB_PORT` from `.env`, defaulting to 8081 and 8080 (the integration tests and Cypress read the same two settings).
- Database `brokerflow`; roles and schemas `transactions`, `compliance`, `partner`, `commission`, `backoffice`, `property`; Postgres 15 or later (`server_version_num` ≥ 150000). `PGHOST`/`PGPORT` override `127.0.0.1:5432`; `PGUSER` overrides `postgres` for setup.
- Everything the launcher creates is under `.local/` (binaries, logs, documents).
- Each start layer waits at most 60 s for `GET /readyz` = 200; on failure print that service's last 20 log lines, stop everything, exit 1.
- Never print a secret: not the `.env` values, not the Postgres superuser password. psql asks for that password itself.
- Commit messages end with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Before Task 1 (once, in the worktree)

The worktree is fresh: it has no `node_modules`, `.venv` or `.env`.

```sh
npm ci
uv sync --all-packages --frozen
npm run build
npm run env:generate
```

Expected: each ends without an error. (`npm run build` is needed because packages import each other's `dist/`.
`env:generate` writes a `.env` with random secrets; never print it.)

## File map

| File | Change | Responsibility |
|---|---|---|
| `platform/observability/node/src/server.ts` | modify | `listen` honours `HOST` |
| `platform/observability/node/src/server.test.ts` | create | tests for that |
| `platform/observability/go/server.go` | modify | `Run` honours `HOST` (`listenAddr`) |
| `platform/observability/go/run_test.go` | modify | tests for that |
| `services/partner-python/src/partner_service/main.py` | modify | uvicorn host from `HOST` |
| `services/partner-python/tests/test_main.py` | create | tests for that |
| `services/compliance-node/src/folder-storage.ts` | create | `DocumentStorage` in a folder |
| `services/compliance-node/src/folder-storage.test.ts` | create | its tests |
| `services/compliance-node/src/storage.ts` | modify | `documentStorageFromEnv` picks folder or MinIO |
| `services/compliance-node/src/storage.test.ts` | modify | tests for the selector |
| `services/compliance-node/src/main.ts` | modify | uses the selector |
| `tools/local-config.mjs` | create | pure: `.env` parsing, the service list, each service's env, layers, setup SQL |
| `tools/local-config.test.mjs` | create | its tests |
| `tools/local-run.mjs` | create | processes: start, log prefixing, readiness, crash and stop |
| `tools/local-run.test.mjs` | create | its tests, with stand-in processes |
| `tools/local.mjs` | create | CLI: `setup` and `up` |
| `eslint.config.js` | modify | `fetch`, `AbortSignal`, `setTimeout` globals for `.mjs` |
| `package.json` | modify | `local`, `local:setup` scripts |
| `.gitignore` | modify | `.local/` |
| `tools/README.md` | modify | a row for `local.mjs` |
| `README.md` | modify | "Running without containers" section, Commands rows, ADR list item 12 |
| `docs/adr/ADR-012-running-without-containers.md` | create | the decision |
| `docs/plans/2026-12-18-run-without-containers-design.md` | modify | tidy the line wrap at lines 69–71 |

---

### Task 1: `HOST` in the three service kits

**Files:**
- Modify: `platform/observability/node/src/server.ts`
- Create: `platform/observability/node/src/server.test.ts`
- Modify: `platform/observability/go/server.go:82-91`
- Modify: `platform/observability/go/run_test.go`
- Modify: `services/partner-python/src/partner_service/main.py:26-32`
- Create: `services/partner-python/tests/test_main.py`

**Interfaces:**
- Consumes: nothing.
- Produces: every service listens on `process.env.HOST` / `HOST` when set (non-empty), on every interface otherwise. Task 7's launcher sets `HOST=127.0.0.1`.

#### Node kit

- [ ] **Step 1: Write the failing test** — create `platform/observability/node/src/server.test.ts`:

```ts
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "@jest/globals";
import Koa from "koa";
import { listen } from "./server.js";

const servers: Server[] = [];
const signals = ["SIGINT", "SIGTERM"] as const;
const listenersBefore = new Map(signals.map((signal) => [signal, process.listeners(signal)]));

async function addressOf(server: Server): Promise<AddressInfo> {
  servers.push(server);
  if (!server.listening) await new Promise((resolve) => server.once("listening", resolve));
  return server.address() as AddressInfo;
}

afterEach(async () => {
  delete process.env.HOST;
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
  // listen() registers shutdown handlers; remove only the ones these tests added.
  for (const signal of signals) {
    for (const listener of process.listeners(signal)) {
      if (!listenersBefore.get(signal)!.includes(listener)) process.removeListener(signal, listener);
    }
  }
});

describe("listen", () => {
  it("listens only on HOST when it is set", async () => {
    process.env.HOST = "127.0.0.1";
    expect((await addressOf(listen(new Koa(), 0))).address).toBe("127.0.0.1");
  });

  it("listens on every interface without HOST", async () => {
    expect(["::", "0.0.0.0"]).toContain((await addressOf(listen(new Koa(), 0))).address);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run (from `platform/observability/node`): `npx cross-env NODE_OPTIONS=--experimental-vm-modules jest src/server.test.ts`
Expected: FAIL — "listens only on HOST when it is set": expected `"127.0.0.1"`, received `"::"`. The second test passes.

- [ ] **Step 3: Implement** — in `platform/observability/node/src/server.ts`, replace the first line of `listen`'s body:

```ts
  const server = app.listen(port, () => logger?.info({ port }, "listening"));
```

with:

```ts
  // HOST limits the server to one address (127.0.0.1 when running without containers); unset, every interface.
  const host = process.env.HOST || undefined;
  const onListening = () => logger?.info({ port, host: host ?? "all interfaces" }, "listening");
  const server = host ? app.listen(port, host, onListening) : app.listen(port, onListening);
```

- [ ] **Step 4: Run it and watch it pass**

Run: `npx cross-env NODE_OPTIONS=--experimental-vm-modules jest src/server.test.ts`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```sh
git add platform/observability/node/src/server.ts platform/observability/node/src/server.test.ts
git commit -m "feat(observability-node): listen on HOST when it is set"
```

#### Go kit

- [ ] **Step 6: Write the failing tests** — append to `platform/observability/go/run_test.go`:

```go
func TestListenAddr(t *testing.T) {
	t.Setenv("HOST", "")
	if got := listenAddr(9101); got != ":9101" {
		t.Errorf("without HOST: %q, want %q", got, ":9101")
	}
	t.Setenv("HOST", "127.0.0.1")
	if got := listenAddr(9101); got != "127.0.0.1:9101" {
		t.Errorf("with HOST: %q, want %q", got, "127.0.0.1:9101")
	}
}

func TestRunListensOnHost(t *testing.T) {
	// 192.0.2.1 (TEST-NET-1) is never a local address, so Run can only fail if it listens on HOST.
	t.Setenv("HOST", "192.0.2.1")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	opts := Options{Name: "probe", Port: freePort(t), Processor: common.NewHealthServiceProcessor(nil)}
	if err := Run(ctx, opts); err == nil {
		t.Error("expected Run to fail: it should listen on HOST, which is not a local address")
	}
}
```

- [ ] **Step 7: Run them and watch them fail**

Run (from `platform/observability/go`): `go test -run "TestListenAddr|TestRunListensOnHost" .`
Expected: FAIL to compile — `undefined: listenAddr`.

- [ ] **Step 8: Implement** — in `platform/observability/go/server.go`:

Add `"net"` and `"strconv"` to the standard-library imports (keep them sorted; `fmt` stays, line 116 still uses it).

Above `// Run serves until ctx is cancelled…`, add:

```go
// listenAddr is where Run listens: HOST and the port, or every interface when HOST is unset or empty.
func listenAddr(port int) string {
	return net.JoinHostPort(EnvString("HOST", ""), strconv.Itoa(port))
}
```

In `Run`, replace `Addr:              fmt.Sprintf(":%d", opts.Port),` with `Addr:              listenAddr(opts.Port),`.

- [ ] **Step 9: Run them and watch them pass, then the package**

Run: `go test -run "TestListenAddr|TestRunListensOnHost" .` → PASS.
Run: `go test ./...` → `ok` for every package (the Postgres test may skip without containers; that is fine here).
Run: `gofmt -l .` → no output.

- [ ] **Step 10: Commit**

```sh
git add platform/observability/go/server.go platform/observability/go/run_test.go
git commit -m "feat(observability-go): listen on HOST when it is set"
```

#### Python service

- [ ] **Step 11: Write the failing tests** — create `services/partner-python/tests/test_main.py`:

```python
import pytest

from partner_service import main as entry


@pytest.fixture
def uvicorn_options(monkeypatch):
    """Runs main() without a database or a server; returns what uvicorn.run was given."""
    options = {}
    monkeypatch.setattr(entry, "configure_logging", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "wait_for_database", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "migrate", lambda *args, **kwargs: None)
    monkeypatch.setattr(entry, "build_app", lambda database_url: "app")
    monkeypatch.setattr(entry.uvicorn, "run", lambda app, **kwargs: options.update(kwargs))
    monkeypatch.setenv("DATABASE_URL", "postgresql://nobody@127.0.0.1:1/none")
    return options


def test_listens_on_host_when_set(monkeypatch, uvicorn_options):
    monkeypatch.setenv("HOST", "127.0.0.1")
    entry.main()
    assert uvicorn_options["host"] == "127.0.0.1"


def test_listens_on_every_interface_without_host(monkeypatch, uvicorn_options):
    monkeypatch.delenv("HOST", raising=False)
    entry.main()
    assert uvicorn_options["host"] == "0.0.0.0"  # noqa: S104 -- the expected default
```

- [ ] **Step 12: Run them and watch them fail**

Run (from `services/partner-python`): `uv run --package partner-python pytest tests/test_main.py -q --no-cov`
Expected: `test_listens_on_host_when_set` FAILS (`'0.0.0.0' == '127.0.0.1'`); the other passes.

- [ ] **Step 13: Implement** — in `services/partner-python/src/partner_service/main.py`, replace

```python
        host="0.0.0.0",  # noqa: S104 -- inside its container; compose publishes no host port
```

with

```python
        # HOST limits the server to one address (127.0.0.1 when running without containers).
        host=env_str("HOST", "0.0.0.0"),  # noqa: S104 -- default inside its container; compose publishes no host port
```

- [ ] **Step 14: Run them and watch them pass, then lint**

Run: `uv run --package partner-python pytest tests/test_main.py -q --no-cov` → 2 passed.
Run (from the repository root): `uv run ruff check services/partner-python && uv run ruff format --check services/partner-python` → no findings.

- [ ] **Step 15: Commit**

```sh
git add services/partner-python/src/partner_service/main.py services/partner-python/tests/test_main.py
git commit -m "feat(partner-python): listen on HOST when it is set"
```

---

### Task 2: A folder document store in compliance-node

**Files:**
- Create: `services/compliance-node/src/folder-storage.ts`
- Create: `services/compliance-node/src/folder-storage.test.ts`
- Modify: `services/compliance-node/src/storage.ts` (add `documentStorageFromEnv`)
- Modify: `services/compliance-node/src/storage.test.ts` (unit tests for it)
- Modify: `services/compliance-node/src/main.ts:20,29`

**Interfaces:**
- Consumes: `DocumentStorage` from `storage.ts` (`bucket`, `check()`, `put(key, content, contentType)`, `get(key)`, `remove(key)`).
- Produces:
  - `createFolderStorage(dir: string): DocumentStorage` — `bucket` is the folder's absolute path.
  - `pathForKey(root: string, key: string): string` — throws `invalid document key` for an unsafe key.
  - `documentStorageFromEnv(env): DocumentStorage` — the folder store when `DOCUMENTS_DIR` is set, MinIO otherwise. Task 5 sets `DOCUMENTS_DIR` to `<repo>/.local/documents`.

- [ ] **Step 1: Write the failing tests** — create `services/compliance-node/src/folder-storage.test.ts`:

```ts
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { createFolderStorage, pathForKey } from "./folder-storage.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "bf-documents-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("createFolderStorage", () => {
  it("writes, reads and removes a file under its key", async () => {
    const storage = createFolderStorage(dir);
    await storage.put("transactions/t1/d1", Buffer.from("%PDF-1.7 one"), "application/pdf");
    expect((await storage.get("transactions/t1/d1")).toString()).toBe("%PDF-1.7 one");
    await storage.remove("transactions/t1/d1");
    await expect(storage.get("transactions/t1/d1")).rejects.toThrow();
  });

  it("replaces a file and leaves no temporary file behind", async () => {
    const storage = createFolderStorage(dir);
    await storage.put("transactions/t1/d1", Buffer.from("first"), "application/pdf");
    await storage.put("transactions/t1/d1", Buffer.from("second"), "application/pdf");
    expect((await storage.get("transactions/t1/d1")).toString()).toBe("second");
    expect(await readdir(join(dir, "transactions", "t1"))).toEqual(["d1"]);
  });

  it("rejects reading a key that has no file", async () => {
    await expect(createFolderStorage(dir).get("transactions/t1/missing")).rejects.toThrow();
  });

  it("removing a key that has no file succeeds, as in MinIO", async () => {
    await expect(createFolderStorage(dir).remove("transactions/t1/missing")).resolves.toBeUndefined();
  });

  it("names the folder as its bucket", () => {
    expect(createFolderStorage(dir).bucket).toBe(resolve(dir));
  });

  it("check passes for a folder, and fails for a missing folder or a file", async () => {
    await expect(createFolderStorage(dir).check()).resolves.toBeUndefined();
    await expect(createFolderStorage(join(dir, "missing")).check()).rejects.toThrow();
    const file = join(dir, "a-file");
    await writeFile(file, "x");
    await expect(createFolderStorage(file).check()).rejects.toThrow(/not a folder/);
  });

  it.each(["", "/abs", "a//b", "a/", "./a", "a/./b", "..", "a/../../b", "a\\b", "C:/x", "a/b:c"])(
    "refuses the key %j, and writes nothing",
    async (key) => {
      const storage = createFolderStorage(join(dir, "store"));
      await expect(storage.put(key, Buffer.from("x"), "application/pdf")).rejects.toThrow(/invalid document key/);
      await expect(storage.get(key)).rejects.toThrow(/invalid document key/);
      await expect(storage.remove(key)).rejects.toThrow(/invalid document key/);
      expect(await readdir(dir)).toEqual([]);
    },
  );
});

describe("pathForKey", () => {
  it("maps each part of the key to a folder under the root", () => {
    expect(pathForKey(resolve(dir), "transactions/t1/d1")).toBe(join(resolve(dir), "transactions", "t1", "d1"));
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

Run (from `services/compliance-node`): `npx cross-env NODE_OPTIONS=--experimental-vm-modules jest src/folder-storage.test.ts`
Expected: FAIL — cannot find module `./folder-storage.js`.

- [ ] **Step 3: Implement** — create `services/compliance-node/src/folder-storage.ts`:

```ts
// Documents in a folder on this computer, for running without containers (DOCUMENTS_DIR; ADR-012).
// MinIO (storage.ts) is the store everywhere else. The file type is not kept: downloads take it from the document's row.
/* eslint-disable security/detect-non-literal-fs-filename -- every path comes from pathForKey, which keeps it inside the folder */
import { randomUUID } from "node:crypto";
import { access, constants, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { DocumentStorage } from "./storage.js";

/** The file for an object key such as transactions/<id>/<documentId>. Refuses any key that could leave the root. */
export function pathForKey(root: string, key: string): string {
  const parts = key.split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\") || part.includes(":"))) {
    throw new Error(`invalid document key: ${JSON.stringify(key)}`);
  }
  return join(root, ...parts);
}

export function createFolderStorage(dir: string): DocumentStorage {
  const root = resolve(dir);
  return {
    bucket: root,
    async check() {
      if (!(await stat(root)).isDirectory()) throw new Error(`${root} is not a folder`);
      await access(root, constants.W_OK);
    },
    async put(key, content) {
      const file = pathForKey(root, key);
      await mkdir(dirname(file), { recursive: true });
      // Write beside the file, then rename: a reader never sees half a file.
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, content);
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    async get(key) {
      return readFile(pathForKey(root, key));
    },
    async remove(key) {
      await rm(pathForKey(root, key), { force: true });
    },
  };
}
```

- [ ] **Step 4: Run them and watch them pass**

Run: `npx cross-env NODE_OPTIONS=--experimental-vm-modules jest src/folder-storage.test.ts`
Expected: PASS (18 tests: 6 + 11 refused keys + 1).

- [ ] **Step 5: Write the failing selector tests** — in `services/compliance-node/src/storage.test.ts`:

Change the import line `import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";` to

```ts
import { createDocumentStorage, documentStorageFromEnv, storageOptionsFromEnv } from "./storage.js";
```

and add these imports beside the existing ones:

```ts
import { tmpdir } from "node:os";
import { resolve } from "node:path";
```

Then add this `describe` right after the existing `describe("storageOptionsFromEnv", …)` block (it needs no container):

```ts
describe("documentStorageFromEnv", () => {
  it("keeps documents in DOCUMENTS_DIR when it is set, even with MinIO settings", () => {
    const storage = documentStorageFromEnv({ DOCUMENTS_DIR: tmpdir(), MINIO_ENDPOINT: "minio", MINIO_ACCESS_KEY: "a", MINIO_SECRET_KEY: "s" });
    expect(storage.bucket).toBe(resolve(tmpdir()));
  });

  it("uses MinIO without DOCUMENTS_DIR", () => {
    const storage = documentStorageFromEnv({ MINIO_ENDPOINT: "minio", MINIO_ACCESS_KEY: "a", MINIO_SECRET_KEY: "s" });
    expect(storage.bucket).toBe("brokerflow-documents");
  });

  it("without either, asks for MinIO's settings", () => {
    expect(() => documentStorageFromEnv({})).toThrow("MINIO_ENDPOINT is required");
  });
});
```

- [ ] **Step 6: Run them and watch them fail**

Run: `npx cross-env SKIP_CONTAINER_TESTS=true NODE_OPTIONS=--experimental-vm-modules jest src/storage.test.ts`
Expected: FAIL — `documentStorageFromEnv` is not a function (or a type error naming it).

- [ ] **Step 7: Implement** — in `services/compliance-node/src/storage.ts`:

Add below the existing imports:

```ts
import { createFolderStorage } from "./folder-storage.js";
```

Add after `storageOptionsFromEnv`:

```ts
/** A folder when DOCUMENTS_DIR is set (running without containers, ADR-012); MinIO otherwise. */
export function documentStorageFromEnv(env: Env): DocumentStorage {
  return env.DOCUMENTS_DIR ? createFolderStorage(env.DOCUMENTS_DIR) : createDocumentStorage(storageOptionsFromEnv(env));
}
```

(`createDocumentStorage` is declared later in the file; a function declaration is hoisted, so this is fine.)

In `services/compliance-node/src/main.ts`, change the import
`import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";` to
`import { documentStorageFromEnv } from "./storage.js";` and the line
`const storage = createDocumentStorage(storageOptionsFromEnv(process.env));` to
`const storage = documentStorageFromEnv(process.env);`.

- [ ] **Step 8: Run them and watch them pass, then the package's lint**

Run: `npx cross-env SKIP_CONTAINER_TESTS=true NODE_OPTIONS=--experimental-vm-modules jest src/storage.test.ts src/folder-storage.test.ts` → PASS.
Run: `npm run lint -w @brokerflow/compliance-node` → no errors.
Run: `npm run build -w @brokerflow/compliance-node` → no errors.

- [ ] **Step 9: Commit**

```sh
git add services/compliance-node/src/folder-storage.ts services/compliance-node/src/folder-storage.test.ts services/compliance-node/src/storage.ts services/compliance-node/src/storage.test.ts services/compliance-node/src/main.ts
git commit -m "feat(compliance-node): keep documents in a folder when DOCUMENTS_DIR is set"
```

---

### Task 3: Launcher settings (`tools/local-config.mjs`)

Pure functions, no I/O, so everything is unit-tested.

**Files:**
- Create: `tools/local-config.mjs`
- Create: `tools/local-config.test.mjs`

**Interfaces:**
- Consumes: nothing.
- Produces (all exported from `tools/local-config.mjs`):
  - `DATABASE = "brokerflow"`
  - `SERVICES`: array of `{ name, kind: "node"|"go"|"python", port, layer: 0|1|2, role?, dir?, portSetting? }`
  - `ROLES`: the six role names; `passwordKey(role) → "TRANSACTIONS_DB_PASSWORD"` etc.
  - `parseEnv(text) → Record<string,string>`
  - `missingSettings(settings) → string[]`
  - `portOf(service, settings) → number`
  - `databaseTarget(env) → { host, port }`
  - `databaseUrl(role, password, { host, port }) → string`
  - `serviceUrls() → { TRANSACTION_GO_URL, …, PROPERTY_GO_URL }`
  - `serviceEnv(service, settings, { root, db }) → Record<string,string>` — only what the launcher adds
  - `layersOf(services) → service[][]`
  - `commandFor(service, root, platform) → { command, args }`
  - `setupSql(settings) → string` (a psql script)

- [ ] **Step 1: Write the failing tests** — create `tools/local-config.test.mjs`:

```js
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  ROLES,
  SERVICES,
  commandFor,
  databaseTarget,
  databaseUrl,
  layersOf,
  missingSettings,
  parseEnv,
  portOf,
  serviceEnv,
  setupSql,
} from "./local-config.mjs";

const SETTINGS = {
  TRANSACTIONS_DB_PASSWORD: "pw-transactions",
  COMPLIANCE_DB_PASSWORD: "pw-compliance",
  PARTNER_DB_PASSWORD: "pw-partner",
  COMMISSION_DB_PASSWORD: "pw-commission",
  BACKOFFICE_DB_PASSWORD: "pw-backoffice",
  PROPERTY_DB_PASSWORD: "pw-property",
  JWT_SECRET: "j".repeat(40),
  SESSION_SECRET: "s".repeat(40),
  DEMO_USER_PASSWORD: "demo-password",
};
const DB = { host: "127.0.0.1", port: 5432 };
const ROOT = join(tmpdir(), "repo");
const service = (name) => SERVICES.find((s) => s.name === name);
const envOf = (name, settings = SETTINGS) => serviceEnv(service(name), settings, { root: ROOT, db: DB });

test("parseEnv reads KEY=VALUE lines and skips comments and blank lines", () => {
  const text = '# comment\r\nAPP_ENV=development\n\nJWT_SECRET=a=b=c\nQUOTED="x y"\n  SPACED = v  \n';
  assert.deepEqual(parseEnv(text), { APP_ENV: "development", JWT_SECRET: "a=b=c", QUOTED: "x y", SPACED: "v" });
});

test("missingSettings names every required setting that is empty or absent", () => {
  assert.deepEqual(missingSettings(SETTINGS), []);
  assert.deepEqual(missingSettings({ ...SETTINGS, JWT_SECRET: "", PARTNER_DB_PASSWORD: undefined }), [
    "PARTNER_DB_PASSWORD",
    "JWT_SECRET",
  ]);
});

test("there are eight services; six own a database role", () => {
  assert.deepEqual(
    SERVICES.map((s) => s.name),
    ["transaction-go", "compliance-node", "partner-python", "commission-node", "backoffice-go", "property-go", "gateway", "web-server"],
  );
  assert.deepEqual(ROLES, ["transactions", "compliance", "partner", "commission", "backoffice", "property"]);
});

test("ports: domain services as in containers; gateway and web server from .env", () => {
  assert.equal(portOf(service("partner-python"), { WEB_PORT: "1" }), 9103);
  assert.equal(portOf(service("gateway"), {}), 8081);
  assert.equal(portOf(service("web-server"), {}), 8080);
  assert.equal(portOf(service("gateway"), { GATEWAY_PORT: "18081" }), 18081);
  assert.equal(portOf(service("web-server"), { WEB_PORT: "not-a-port" }), 8080);
});

test("the database is on 127.0.0.1:5432 unless PGHOST or PGPORT say otherwise", () => {
  assert.deepEqual(databaseTarget({}), { host: "127.0.0.1", port: 5432 });
  assert.deepEqual(databaseTarget({ PGHOST: "db.local", PGPORT: "55433" }), { host: "db.local", port: 55433 });
});

test("databaseUrl encodes the password", () => {
  assert.equal(
    databaseUrl("partner", "p@ss:/x", DB),
    "postgresql://partner:p%40ss%3A%2Fx@127.0.0.1:5432/brokerflow?sslmode=disable",
  );
});

test("every service listens on 127.0.0.1 in development, on its own port", () => {
  for (const s of SERVICES) {
    const env = serviceEnv(s, SETTINGS, { root: ROOT, db: DB });
    assert.equal(env.HOST, "127.0.0.1", s.name);
    assert.equal(env.APP_ENV, "development", s.name);
    assert.equal(env.PORT, String(portOf(s, SETTINGS)), s.name);
  }
});

test("compliance-node gets its role's database, the other services' addresses and the documents folder", () => {
  const env = envOf("compliance-node");
  assert.equal(env.DATABASE_URL, "postgresql://compliance:pw-compliance@127.0.0.1:5432/brokerflow?sslmode=disable");
  assert.equal(env.TRANSACTION_GO_URL, "http://127.0.0.1:9101/thrift");
  assert.equal(env.DOCUMENTS_DIR, join(ROOT, ".local", "documents"));
  assert.equal(env.JWT_SECRET, undefined);
  assert.equal(env.SESSION_SECRET, undefined);
});

test("the Go services get the addresses they call", () => {
  assert.equal(envOf("transaction-go").COMPLIANCE_NODE_URL, "http://127.0.0.1:9102/thrift");
  assert.equal(envOf("transaction-go").PROPERTY_GO_URL, "http://127.0.0.1:9106/thrift");
  assert.equal(envOf("property-go").BACKOFFICE_GO_URL, "http://127.0.0.1:9105/thrift");
});

test("the gateway gets all six addresses and its secrets, but no database", () => {
  const env = envOf("gateway", { ...SETTINGS, GATEWAY_PORT: "18081" });
  assert.equal(env.PORT, "18081");
  assert.equal(env.PARTNER_PYTHON_URL, "http://127.0.0.1:9103/thrift");
  assert.equal(env.COMMISSION_NODE_URL, "http://127.0.0.1:9104/thrift");
  assert.equal(env.JWT_SECRET, SETTINGS.JWT_SECRET);
  assert.equal(env.DEMO_USER_PASSWORD, SETTINGS.DEMO_USER_PASSWORD);
  assert.equal(env.DATABASE_URL, undefined);
  assert.equal(env.SESSION_SECRET, undefined);
});

test("the web server finds the gateway and the built React app, with plain-HTTP cookies", () => {
  const env = envOf("web-server", { ...SETTINGS, GATEWAY_PORT: "18081" });
  assert.equal(env.GATEWAY_URL, "http://127.0.0.1:18081");
  assert.equal(env.WEB_DIST, join(ROOT, "apps", "web-hydra", "dist"));
  assert.equal(env.COOKIE_SECURE, "false");
  assert.equal(env.SESSION_SECRET, SETTINGS.SESSION_SECRET);
  assert.equal(env.JWT_SECRET, undefined);
});

test("layers: the six domain services, then the gateway, then the web server", () => {
  assert.deepEqual(
    layersOf(SERVICES).map((layer) => layer.map((s) => s.name)),
    [
      ["transaction-go", "compliance-node", "partner-python", "commission-node", "backoffice-go", "property-go"],
      ["gateway"],
      ["web-server"],
    ],
  );
});

test("commands: Node runs dist/main.js, Go runs the binary in .local/bin, Python runs through uv", () => {
  assert.deepEqual(commandFor(service("gateway"), ROOT, "win32"), {
    command: process.execPath,
    args: [join(ROOT, "platform", "gateway", "dist", "main.js")],
  });
  assert.equal(commandFor(service("transaction-go"), ROOT, "win32").command, join(ROOT, ".local", "bin", "transaction-go.exe"));
  assert.equal(commandFor(service("transaction-go"), ROOT, "linux").command, join(ROOT, ".local", "bin", "transaction-go"));
  assert.deepEqual(commandFor(service("partner-python"), ROOT, "win32"), {
    command: "uv",
    args: ["run", "--frozen", "--package", "partner-python", "partner-python"],
  });
});

test("setup SQL: checks the version, creates the database once, then works inside it", () => {
  const sql = setupSql(SETTINGS);
  assert.match(sql, /^\\set ON_ERROR_STOP on$/m);
  assert.match(sql, /server_version_num'\)::int < 150000/);
  assert.match(sql, /SELECT 'CREATE DATABASE brokerflow ENCODING ''UTF8'' TEMPLATE template0' WHERE NOT EXISTS \(SELECT FROM pg_database WHERE datname = 'brokerflow'\)\\gexec/);
  const connect = sql.indexOf("\\connect brokerflow");
  assert.ok(connect > 0);
  assert.ok(sql.indexOf("REVOKE ALL ON SCHEMA public FROM PUBLIC;") > connect, "the public schema is brokerflow's");
  assert.ok(sql.indexOf("REVOKE ALL ON DATABASE brokerflow FROM PUBLIC;") > connect);
});

test("setup SQL: each role is created only if missing, and its password, schema and search_path are set", () => {
  const sql = setupSql(SETTINGS);
  for (const role of ROLES) {
    assert.ok(sql.includes(`IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} LOGIN;`), role);
    assert.ok(sql.includes(`ALTER ROLE ${role} WITH LOGIN PASSWORD 'pw-${role}';`), role);
    assert.ok(sql.includes(`GRANT CONNECT ON DATABASE brokerflow TO ${role};`), role);
    assert.ok(sql.includes(`CREATE SCHEMA IF NOT EXISTS ${role} AUTHORIZATION ${role};`), role);
    assert.ok(sql.includes(`ALTER ROLE ${role} SET search_path = ${role};`), role);
  }
});

test("setup SQL: a quote in a password is doubled; an empty password is refused", () => {
  assert.ok(setupSql({ ...SETTINGS, PARTNER_DB_PASSWORD: "it's" }).includes("PASSWORD 'it''s';"));
  assert.throws(() => setupSql({ ...SETTINGS, PARTNER_DB_PASSWORD: "" }), /PARTNER_DB_PASSWORD is empty/);
});

// Needs a throwaway Postgres: the test sets the six roles' passwords to the values above.
const SCRATCH = process.env.PG_SCRATCH_ADMIN_URL;

test(
  "setup SQL runs on a real server, and a second run changes nothing",
  { skip: !SCRATCH && "set PG_SCRATCH_ADMIN_URL to a throwaway server's superuser URL to run it" },
  () => {
    const urlFor = (database, user, password) => {
      const url = new URL(SCRATCH);
      url.pathname = `/${database}`;
      if (user) Object.assign(url, { username: user, password });
      return url.href;
    };
    const psql = (url, args) => {
      const result = spawnSync("psql", ["-X", "-q", "-At", url, ...args], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    // One -c per query: psql prints only the last result of a -c that holds several.
    const snapshot = () =>
      psql(urlFor("brokerflow"), [
        "-c",
        `SELECT rolname, rolcanlogin, rolconfig FROM pg_roles WHERE rolname = ANY('{${ROLES}}') ORDER BY rolname`,
        "-c",
        `SELECT nspname, nspowner::regrole, nspacl FROM pg_namespace WHERE nspname = ANY('{${ROLES},public}') ORDER BY nspname`,
        "-c",
        "SELECT datacl FROM pg_database WHERE datname = 'brokerflow'",
      ]);
    const dir = mkdtempSync(join(tmpdir(), "bf-setup-"));
    try {
      const file = join(dir, "setup.sql");
      writeFileSync(file, setupSql(SETTINGS));
      psql(urlFor("postgres"), ["-f", file]);
      const first = snapshot();
      psql(urlFor("postgres"), ["-f", file]);
      assert.equal(snapshot(), first);
      assert.equal(psql(urlFor("brokerflow", "transactions", "pw-transactions"), ["-c", "SHOW search_path"]), "transactions");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node --test tools/local-config.test.mjs`
Expected: FAIL — cannot find module `./local-config.mjs`.

- [ ] **Step 3: Implement** — create `tools/local-config.mjs`:

```js
// What runs, and with which settings, when the app runs without containers (tools/local.mjs, ADR-012).
// Pure functions: no files, no processes.
import { join } from "node:path";

export const DATABASE = "brokerflow";

/**
 * The eight processes. Layer 0 is the domain services, layer 1 the gateway, layer 2 the web server: each layer starts
 * once the one before is ready. `role` is the service's database role and schema (deploy/podman/postgres/init.sh).
 */
export const SERVICES = [
  { name: "transaction-go", kind: "go", port: 9101, layer: 0, role: "transactions" },
  { name: "compliance-node", kind: "node", dir: "services/compliance-node", port: 9102, layer: 0, role: "compliance" },
  { name: "partner-python", kind: "python", port: 9103, layer: 0, role: "partner" },
  { name: "commission-node", kind: "node", dir: "services/commission-node", port: 9104, layer: 0, role: "commission" },
  { name: "backoffice-go", kind: "go", port: 9105, layer: 0, role: "backoffice" },
  { name: "property-go", kind: "go", port: 9106, layer: 0, role: "property" },
  { name: "gateway", kind: "node", dir: "platform/gateway", port: 8081, portSetting: "GATEWAY_PORT", layer: 1 },
  { name: "web-server", kind: "node", dir: "apps/web-server", port: 8080, portSetting: "WEB_PORT", layer: 2 },
];

export const ROLES = SERVICES.filter((s) => s.role).map((s) => s.role);

export function passwordKey(role) {
  return `${role.toUpperCase()}_DB_PASSWORD`;
}

const REQUIRED_SETTINGS = [...ROLES.map(passwordKey), "JWT_SECRET", "SESSION_SECRET", "DEMO_USER_PASSWORD"];

/** KEY=VALUE lines of a .env file. Comments and blank lines are skipped; one pair of surrounding quotes is removed. */
export function parseEnv(text) {
  const entries = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const eq = line.indexOf("=");
    if (line.startsWith("#") || eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1);
    entries.push([line.slice(0, eq).trim(), value]);
  }
  return Object.fromEntries(entries);
}

export function missingSettings(settings) {
  return REQUIRED_SETTINGS.filter((key) => !settings[key]);
}

/** The gateway's and the web server's ports follow GATEWAY_PORT and WEB_PORT in .env, as the tests expect. */
export function portOf(service, settings) {
  const configured = service.portSetting ? Number.parseInt(settings[service.portSetting] ?? "", 10) : Number.NaN;
  return Number.isInteger(configured) && configured > 0 ? configured : service.port;
}

export function databaseTarget(env) {
  return { host: env.PGHOST || "127.0.0.1", port: Number.parseInt(env.PGPORT ?? "", 10) || 5432 };
}

export function databaseUrl(role, password, { host, port }) {
  return `postgresql://${role}:${encodeURIComponent(password)}@${host}:${port}/${DATABASE}?sslmode=disable`;
}

/** TRANSACTION_GO_URL and the like: where each domain service answers Thrift. */
export function serviceUrls() {
  return Object.fromEntries(
    SERVICES.filter((s) => s.layer === 0).map((s) => [`${s.name.toUpperCase().replaceAll("-", "_")}_URL`, `http://127.0.0.1:${s.port}/thrift`]),
  );
}

/** The settings the launcher adds for one service, on top of its own environment. */
export function serviceEnv(service, settings, { root, db }) {
  // Development is the only mode in which the gateway and the web server run without Redis.
  const env = { APP_ENV: "development", HOST: "127.0.0.1", PORT: String(portOf(service, settings)) };
  if (service.role) env.DATABASE_URL = databaseUrl(service.role, settings[passwordKey(service.role)], db);
  if (service.layer === 0 || service.name === "gateway") Object.assign(env, serviceUrls());
  if (service.name === "compliance-node") env.DOCUMENTS_DIR = join(root, ".local", "documents");
  if (service.name === "gateway") {
    Object.assign(env, { JWT_SECRET: settings.JWT_SECRET, DEMO_USER_PASSWORD: settings.DEMO_USER_PASSWORD });
  }
  if (service.name === "web-server") {
    const gateway = SERVICES.find((s) => s.name === "gateway");
    Object.assign(env, {
      SESSION_SECRET: settings.SESSION_SECRET,
      GATEWAY_URL: `http://127.0.0.1:${portOf(gateway, settings)}`,
      WEB_DIST: join(root, "apps", "web-hydra", "dist"),
      COOKIE_SECURE: "false",
    });
  }
  return env;
}

export function layersOf(services) {
  const layers = [];
  for (const service of services) (layers[service.layer] ??= []).push(service);
  return layers;
}

/** How to start a service. Telemetry is off locally, so Node needs no --import of the telemetry preload. */
export function commandFor(service, root, platform) {
  switch (service.kind) {
    case "node":
      return { command: process.execPath, args: [join(root, service.dir, "dist", "main.js")] };
    case "go":
      return { command: join(root, ".local", "bin", platform === "win32" ? `${service.name}.exe` : service.name), args: [] };
    case "python":
      return { command: "uv", args: ["run", "--frozen", "--package", service.name, service.name] };
    default:
      throw new Error(`unknown kind of service: ${service.kind}`);
  }
}

function sqlLiteral(text) {
  return `'${text.replaceAll("'", "''")}'`;
}

/**
 * A psql script, run as a superuser, that does what deploy/podman/postgres/init.sh does for the containers, but can
 * run again: it creates only what is missing, and sets each role's password from .env every time.
 */
export function setupSql(settings) {
  const lines = [
    "\\set ON_ERROR_STOP on",
    "DO $$ BEGIN",
    "  IF current_setting('server_version_num')::int < 150000 THEN",
    "    RAISE EXCEPTION 'BrokerFlow needs Postgres 15 or later; this server is %', current_setting('server_version');",
    "  END IF;",
    "END $$;",
    `SELECT 'CREATE DATABASE ${DATABASE} ENCODING ''UTF8'' TEMPLATE template0' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${DATABASE}')\\gexec`,
    `\\connect ${DATABASE}`,
    // PUBLIC loses its default rights, so one service cannot read another's schema.
    `REVOKE ALL ON DATABASE ${DATABASE} FROM PUBLIC;`,
    "REVOKE ALL ON SCHEMA public FROM PUBLIC;",
  ];
  for (const role of ROLES) {
    const password = settings[passwordKey(role)];
    if (!password) throw new Error(`${passwordKey(role)} is empty in .env`);
    lines.push(
      `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} LOGIN; END IF; END $$;`,
      `ALTER ROLE ${role} WITH LOGIN PASSWORD ${sqlLiteral(password)};`,
      `GRANT CONNECT ON DATABASE ${DATABASE} TO ${role};`,
      `CREATE SCHEMA IF NOT EXISTS ${role} AUTHORIZATION ${role};`,
      `ALTER ROLE ${role} SET search_path = ${role};`,
    );
  }
  return `${lines.join("\n")}\n`;
}
```

- [ ] **Step 4: Run them and watch them pass**

Run: `node --test tools/local-config.test.mjs`
Expected: all pass; the real-server test reports `skipped` (it runs in Task 7).

- [ ] **Step 5: Lint**

Run: `npx eslint tools/local-config.mjs tools/local-config.test.mjs` → no errors.

- [ ] **Step 6: Commit**

```sh
git add tools/local-config.mjs tools/local-config.test.mjs
git commit -m "feat(tools): settings for running the app without containers"
```

---

### Task 4: Launcher processes (`tools/local-run.mjs`)

**Files:**
- Create: `tools/local-run.mjs`
- Create: `tools/local-run.test.mjs`
- Modify: `eslint.config.js:45` (globals for `.mjs` files)

**Interfaces:**
- Consumes: nothing from Task 3 (it works on any `{ name, command, args, cwd, env, port }` objects).
- Produces (exported from `tools/local-run.mjs`):
  - `prefixLine(name, line, width, colour?) → string`
  - `colourFor(index) → number`
  - `portFree(port, host = "127.0.0.1") → Promise<boolean>`
  - `waitReady(url, { timeoutMs, intervalMs, gone }) → Promise<boolean>`
  - `killTree(child)`
  - `startService(service, { logFile, write, width, colour, keep }) → handle` where `handle = { name, child, code, tail(), exited: Promise }`; `code` is `undefined` while it runs
  - `class Supervisor` — `new Supervisor({ logDir, write?, colours?, width?, keep?, graceMs? })`; `.startLayers(layers, { readyUrl, timeoutMs?, intervalMs? }) → Promise<boolean>`; `.stop(code = 0)`; `.fail(name, why, tail)`; `.handles`; `.done: Promise<number>` (0 after `stop()`, 1 after a failure)

- [ ] **Step 1: Add the globals** — in `eslint.config.js`, the `.mjs` block's `globals` becomes:

```js
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        structuredClone: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        setTimeout: "readonly",
      },
```

- [ ] **Step 2: Write the failing tests** — create `tools/local-run.test.mjs`:

```js
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { Supervisor, portFree, prefixLine, waitReady } from "./local-run.mjs";

const logDir = mkdtempSync(join(tmpdir(), "bf-local-run-"));
after(() => rmSync(logDir, { recursive: true, force: true }));

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A stand-in service: a small Node program given as source text, with PORT in its environment. */
async function standIn(name, source, extraEnv = {}) {
  const port = await freePort();
  return { name, port, command: process.execPath, args: ["-e", source], cwd: process.cwd(), env: { ...process.env, ...extraEnv, PORT: String(port) } };
}

const SERVE = "require('node:http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1', () => console.log('listening'));";
// Starts serving only if DEP_PORT already answers: it proves its layer started after the one before was ready.
const SERVE_AFTER_DEP = `fetch('http://127.0.0.1:' + process.env.DEP_PORT).then(() => { ${SERVE} }, () => process.exit(5));`;
const NEVER_READY = "console.log('starting'); setInterval(() => {}, 1000);";
const CRASH_LATER = `${SERVE} setTimeout(() => { console.log('boom'); process.exit(3); }, 1500);`;

function supervisor() {
  const out = [];
  return { out, sup: new Supervisor({ logDir, write: (line) => out.push(line), colours: false, graceMs: 50 }) };
}
const options = (timeoutMs = 10_000) => ({ readyUrl: (s) => `http://127.0.0.1:${s.port}/readyz`, timeoutMs, intervalMs: 50 });

test("prefixLine pads the name, with or without colour", () => {
  assert.equal(prefixLine("gateway", "hello", 10), "gateway    | hello");
  assert.equal(prefixLine("gateway", "hello", 10, 36), "\x1b[36mgateway   \x1b[0m | hello");
});

test("portFree is false while something listens on the port", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  assert.equal(await portFree(port), false);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await portFree(port), true);
});

test("waitReady gives up at once when the service is gone", async () => {
  const started = Date.now();
  assert.equal(await waitReady(`http://127.0.0.1:${await freePort()}/readyz`, { timeoutMs: 10_000, gone: () => true }), false);
  assert.ok(Date.now() - started < 1000);
});

test("layers start in order; stop() ends every service and done is 0; each log file holds its lines", async () => {
  const { out, sup } = supervisor();
  const first = await standIn("first", SERVE);
  const second = await standIn("second", SERVE_AFTER_DEP, { DEP_PORT: String(first.port) });
  assert.equal(await sup.startLayers([[first], [second]], options()), true);
  assert.ok(out.includes(prefixLine("first", "listening", 15)), out.join("\n"));
  assert.ok(out.includes(prefixLine("second", "listening", 15)), out.join("\n"));
  sup.stop();
  assert.equal(await sup.done, 0);
  await Promise.all(sup.handles.map((handle) => handle.exited));
  assert.equal(readFileSync(join(logDir, "first.log"), "utf8"), "listening\n");
});

test("a service that is never ready: its last lines are printed, the others stop, done is 1", async () => {
  const { out, sup } = supervisor();
  const ready = await standIn("ready", SERVE);
  const never = await standIn("never", NEVER_READY);
  assert.equal(await sup.startLayers([[ready, never]], options(1000)), false);
  assert.equal(await sup.done, 1);
  assert.ok(out.includes("never was not ready within 1 s. Its last log lines:"), out.join("\n"));
  assert.ok(out.includes("  starting"));
  await Promise.all(sup.handles.map((handle) => handle.exited));
});

test("a service that exits by itself is named, and the others stop", async () => {
  const { out, sup } = supervisor();
  const steady = await standIn("steady", SERVE);
  const crasher = await standIn("crasher", CRASH_LATER);
  assert.equal(await sup.startLayers([[steady, crasher]], options()), true);
  assert.equal(await sup.done, 1);
  assert.ok(out.includes("crasher exited by itself (code 3). Its last log lines:"), out.join("\n"));
  assert.ok(out.includes("  boom"));
  await Promise.all(sup.handles.map((handle) => handle.exited));
});

test("a later start replaces the old log", async () => {
  for (let run = 0; run < 2; run += 1) {
    const { sup } = supervisor();
    assert.equal(await sup.startLayers([[await standIn("again", SERVE)]], options()), true);
    sup.stop();
    await sup.done;
    await Promise.all(sup.handles.map((handle) => handle.exited));
  }
  assert.equal(readFileSync(join(logDir, "again.log"), "utf8"), "listening\n");
});
```

- [ ] **Step 3: Run them and watch them fail**

Run: `node --test tools/local-run.test.mjs`
Expected: FAIL — cannot find module `./local-run.mjs`.

- [ ] **Step 4: Implement** — create `tools/local-run.mjs`:

```js
// Starting, watching and stopping the processes of a local run (tools/local.mjs, ADR-012).
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const COLOURS = [36, 33, 35, 32, 34, 96, 93, 95]; // ANSI foreground colours

export function colourFor(index) {
  return COLOURS[index % COLOURS.length];
}

/** "name | line", the name padded to `width`, and coloured when `colour` is given. */
export function prefixLine(name, line, width, colour) {
  const label = name.padEnd(width);
  return colour === undefined ? `${label} | ${line}` : `\x1b[${colour}m${label}\x1b[0m | ${line}`;
}

/** Whether `port` can be listened on at `host` right now. */
export function portFree(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

/** Polls `url` until it answers 200. False after `timeoutMs`, or as soon as `gone()` is true. */
export async function waitReady(url, { timeoutMs = 60_000, intervalMs = 500, gone = () => false } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!gone() && Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      await response.arrayBuffer();
      if (response.status === 200) return true;
    } catch {
      // Not listening yet.
    }
    await sleep(intervalMs);
  }
  return false;
}

/** Stops a process and every process it started (uv starts Python; Windows needs taskkill /T for that). */
export function killTree(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM"); // its process group: it was started detached
    } catch {
      child.kill("SIGTERM");
    }
  }
}

/**
 * Starts one service. Each line it prints goes to `write`, prefixed, and to `logFile`, which is emptied first.
 * The last `keep` lines are kept for an error report.
 */
export function startService(service, { logFile, write, width, colour, keep = 20 }) {
  writeFileSync(logFile, "");
  const lines = [];
  const onLine = (line) => {
    appendFileSync(logFile, `${line}\n`);
    lines.push(line);
    if (lines.length > keep) lines.shift();
    write(prefixLine(service.name, line, width, colour));
  };
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    env: service.env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    // Outside Windows the launcher stops a service through its process group.
    detached: process.platform !== "win32",
  });
  const handle = { name: service.name, child, code: undefined, tail: () => [...lines] };
  createInterface({ input: child.stdout }).on("line", onLine);
  createInterface({ input: child.stderr }).on("line", onLine);
  handle.exited = new Promise((resolve) => {
    const settle = (code) => {
      if (handle.code !== undefined) return;
      handle.code = code;
      resolve(code);
    };
    child.once("exit", (code, signal) => settle(code ?? signal));
    child.once("error", (error) => {
      onLine(`could not start: ${error.message}`);
      settle(-1);
    });
  });
  return handle;
}

export class Supervisor {
  #handles = [];
  #stopping = false;
  #finish = () => {};
  /** The launcher's exit code: 0 after stop(), 1 after a failure. */
  done = new Promise((resolve) => {
    this.#finish = resolve;
  });

  constructor({ logDir, write = (line) => console.log(line), colours = Boolean(process.stdout.isTTY), width = 15, keep = 20, graceMs = 300 }) {
    this.logDir = logDir;
    this.write = write;
    this.colours = colours;
    this.width = width;
    this.keep = keep;
    this.graceMs = graceMs;
  }

  get handles() {
    return [...this.#handles];
  }

  start(service) {
    const handle = startService(service, {
      logFile: join(this.logDir, `${service.name}.log`),
      write: this.write,
      width: this.width,
      colour: this.colours ? colourFor(this.#handles.length) : undefined,
      keep: this.keep,
    });
    this.#handles.push(handle);
    void handle.exited.then((code) => {
      // Ctrl+C reaches every process in the console at once; give the launcher's own handler time to run first.
      setTimeout(() => this.fail(handle.name, `exited by itself (code ${code})`, handle.tail()), this.graceMs);
    });
    return handle;
  }

  /** Starts each layer once every service of the one before answers readyUrl(service) with 200. */
  async startLayers(layers, { readyUrl, timeoutMs = 60_000, intervalMs = 500 }) {
    for (const layer of layers) {
      if (this.#stopping) return false;
      const handles = layer.map((service) => this.start(service));
      const ready = await Promise.all(
        handles.map((handle, i) =>
          waitReady(readyUrl(layer[i]), { timeoutMs, intervalMs, gone: () => this.#stopping || handle.code !== undefined }),
        ),
      );
      if (this.#stopping) return false;
      const late = ready.indexOf(false);
      if (late !== -1) {
        const handle = handles[late];
        // A service that exited is reported by its exit watcher, a moment later.
        if (handle.code === undefined) this.fail(handle.name, `was not ready within ${timeoutMs / 1000} s`, handle.tail());
        await this.done;
        return false;
      }
    }
    return true;
  }

  /** Reports why `name` failed, with its last log lines, and stops everything. Only the first failure is reported. */
  fail(name, why, tail = []) {
    if (this.#stopping) return;
    this.write(`${name} ${why}. Its last log lines:`);
    for (const line of tail) this.write(`  ${line}`);
    this.stop(1);
  }

  stop(code = 0) {
    if (this.#stopping) return;
    this.#stopping = true;
    for (const handle of this.#handles) killTree(handle.child);
    this.#finish(code);
  }
}
```

- [ ] **Step 5: Run them and watch them pass**

Run: `node --test tools/local-run.test.mjs`
Expected: all 7 pass. Then check nothing is left running: `tasklist //FI "IMAGENAME eq node.exe"` shows no extra node processes started by the test (compare the count before and after).

- [ ] **Step 6: Lint**

Run: `npx eslint tools/local-run.mjs tools/local-run.test.mjs eslint.config.js` → no errors.

- [ ] **Step 7: Commit**

```sh
git add tools/local-run.mjs tools/local-run.test.mjs eslint.config.js
git commit -m "feat(tools): start, watch and stop local processes in layers"
```

---

### Task 5: The launcher CLI, npm scripts and `.local/`

**Files:**
- Create: `tools/local.mjs`
- Modify: `package.json` (scripts)
- Modify: `.gitignore`
- Modify: `tools/README.md` (table row)

**Interfaces:**
- Consumes: everything Task 3 and Task 4 export, by the names listed there.
- Produces: `npm run local:setup` (= `node tools/local.mjs setup`) and `npm run local` (= `node tools/local.mjs up`).

This task's code is the glue between tested pieces; it is checked by running it (Task 7), not by unit tests.

- [ ] **Step 1: Create `tools/local.mjs`**

```js
#!/usr/bin/env node
// Runs BrokerFlow without containers (ADR-012). Once per computer: `npm run local:setup`. Then: `npm run local`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATABASE, SERVICES, commandFor, databaseTarget, layersOf, missingSettings, parseEnv, portOf, serviceEnv, setupSql } from "./local-config.mjs";
import { Supervisor, portFree } from "./local-run.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL = join(ROOT, ".local");

/** A problem the user can fix: printed as one message, without a stack trace. */
class LocalError extends Error {}

function readSettings() {
  const file = join(ROOT, ".env");
  if (!existsSync(file)) {
    throw new LocalError("There is no .env at the repository root. Create one with: npm run env:generate");
  }
  const settings = parseEnv(readFileSync(file, "utf8"));
  const missing = missingSettings(settings);
  if (missing.length > 0) throw new LocalError(`.env has no value for: ${missing.join(", ")}`);
  return settings;
}

function requirePsql() {
  if (spawnSync("psql", ["--version"], { stdio: "ignore" }).error) {
    throw new LocalError("psql is not on the PATH. Install Postgres 15 or later, and add its bin folder to the PATH.");
  }
}

function setup() {
  const settings = readSettings();
  requirePsql();
  const { host, port } = databaseTarget(process.env);
  const user = process.env.PGUSER || "postgres";
  mkdirSync(LOCAL, { recursive: true });
  // The script goes in a file, not stdin, so that psql can ask for the password on the terminal.
  const file = join(LOCAL, "setup.sql");
  writeFileSync(file, setupSql(settings), { mode: 0o600 });
  try {
    console.log(`Setting up database "${DATABASE}" on ${host}:${port} as ${user}. psql asks for ${user}'s password.`);
    const result = spawnSync("psql", ["-X", "-q", "-h", host, "-p", String(port), "-U", user, "-d", "postgres", "-f", file], { stdio: "inherit" });
    if (result.status !== 0) throw new LocalError("Setup failed; psql's message is above.");
  } finally {
    rmSync(file, { force: true });
  }
  console.log("Done. Start the app with: npm run local");
}

function checkDatabase(settings, { host, port }) {
  requirePsql();
  const result = spawnSync("psql", ["-X", "-w", "-At", "-h", host, "-p", String(port), "-U", "transactions", "-d", DATABASE, "-c", "SELECT 1"], {
    encoding: "utf8",
    env: { ...process.env, PGPASSWORD: settings.TRANSACTIONS_DB_PASSWORD, PGCONNECT_TIMEOUT: "5" },
  });
  if (result.status !== 0) {
    throw new LocalError(
      `Cannot reach database "${DATABASE}" on ${host}:${port} as role transactions: ${result.stderr.trim()}\n` +
        "Check that Postgres is running, and run npm run local:setup if you have not yet (or after changing .env).",
    );
  }
}

async function checkPorts(ports) {
  const busy = [];
  for (const port of ports) if (!(await portFree(port))) busy.push(port);
  if (busy.length > 0) {
    throw new LocalError(
      `Already in use on 127.0.0.1: port ${busy.join(", ")}. Stop what uses it (the container stack: npm run stack:down), or change WEB_PORT or GATEWAY_PORT in .env.`,
    );
  }
}

function run(what, command, args) {
  console.log(`> ${what}`);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit" });
  if (result.error || result.status !== 0) throw new LocalError(`${what} failed; see above.`);
}

function build() {
  console.log("> npm run build");
  // npm is a .cmd script on Windows, which only a shell can start.
  const npm = spawnSync("npm run build", { cwd: ROOT, stdio: "inherit", shell: true });
  if (npm.status !== 0) throw new LocalError("npm run build failed; see above.");
  for (const service of SERVICES.filter((s) => s.kind === "go")) {
    const { command } = commandFor(service, ROOT, process.platform);
    run(`go build ${service.name}`, "go", ["build", "-o", command, `./services/${service.name}/cmd/${service.name}`]);
  }
  run("uv sync", "uv", ["sync", "--frozen", "--all-packages"]);
}

async function up() {
  const settings = readSettings();
  const db = databaseTarget(process.env);
  checkDatabase(settings, db);
  await checkPorts(SERVICES.map((service) => portOf(service, settings)));
  build();
  for (const dir of ["logs", "documents"]) mkdirSync(join(LOCAL, dir), { recursive: true });

  const inherited = { ...process.env };
  // Without these the services keep sessions and refresh tokens in memory, and run without telemetry.
  delete inherited.REDIS_URL;
  delete inherited.OTEL_EXPORTER_OTLP_ENDPOINT;
  const services = SERVICES.map((service) => ({
    ...service,
    ...commandFor(service, ROOT, process.platform),
    port: portOf(service, settings),
    cwd: ROOT,
    env: { ...inherited, ...serviceEnv(service, settings, { root: ROOT, db }) },
  }));

  const supervisor = new Supervisor({ logDir: join(LOCAL, "logs") });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => supervisor.stop(0));
  const started = await supervisor.startLayers(layersOf(services), { readyUrl: (s) => `http://127.0.0.1:${s.port}/readyz` });
  if (started) {
    const web = services.find((s) => s.name === "web-server").port;
    console.log(`\nBrokerFlow is running: http://127.0.0.1:${web}`);
    console.log("Sign in as coordinator (or agent, compliance, finance, office, broker, admin). The password is DEMO_USER_PASSWORD in .env.");
    console.log("Logs are in .local/logs. Press Ctrl+C to stop.\n");
  }
  process.exit(await supervisor.done);
}

const COMMANDS = { setup, up };
const name = process.argv[2] ?? "";
try {
  if (!Object.hasOwn(COMMANDS, name)) throw new LocalError("Usage: node tools/local.mjs setup | up");
  await COMMANDS[name]();
} catch (error) {
  if (!(error instanceof LocalError)) throw error;
  console.error(error.message);
  process.exit(1);
}
```

- [ ] **Step 2: npm scripts** — in the root `package.json` `scripts`, after `"env:generate": "node tools/make-env.mjs",` add:

```json
    "local": "node tools/local.mjs up",
    "local:setup": "node tools/local.mjs setup",
```

- [ ] **Step 3: `.gitignore`** — after the `.env` / `!.env.example` lines add:

```
# Binaries, logs and documents of a run without containers (npm run local)
.local/
```

- [ ] **Step 4: `tools/README.md`** — add this row to the table, after the `make-env.mjs` row:

```markdown
| [`local.mjs`](local.mjs) | Runs the app without containers, with [`local-config.mjs`](local-config.mjs) and [`local-run.mjs`](local-run.mjs) | `npm run local:setup` once, then `npm run local` |
```

- [ ] **Step 5: Smoke-check what runs without a database**

Run: `node tools/local.mjs` → prints `Usage: node tools/local.mjs setup | up`, exit code 1.
Run: `PGPORT=1 npm run local` → fails with `Cannot reach database "brokerflow" on 127.0.0.1:1 as role transactions: …`, exit code 1, no build started.

- [ ] **Step 6: Lint and the tool tests**

Run: `npm run lint:tools` → no errors.
Run: `npm run test:tools` → all pass (the real-server test skipped).

- [ ] **Step 7: Commit**

```sh
git add tools/local.mjs package.json .gitignore tools/README.md
git commit -m "feat(tools): npm run local and local:setup run the app without containers"
```

---

### Task 6: Documentation

**Files:**
- Modify: `README.md` (new section after "Running one container at a time"; two Commands rows; ADR list item 12)
- Create: `docs/adr/ADR-012-running-without-containers.md`
- Modify: `docs/plans/2026-12-18-run-without-containers-design.md:69-73` (line wrap only)

**Interfaces:** none.

- [ ] **Step 1: ADR-012** — create `docs/adr/ADR-012-running-without-containers.md`:

```markdown
# ADR-012: Running without containers

- **Status:** Accepted (experiment, branch `experiment/run-without-containers`)
- **Date:** 2026-12-18

## Context

The app runs as fourteen containers under Podman: its eight processes, plus Postgres, Redis, MinIO (and a job that
creates its bucket), and four for monitoring. Where Podman can't run, or runs slowly, nothing runs at all: a
company laptop without virtualisation rights, or a computer short of memory.

Every process already takes its settings from the environment. Redis is already optional in development: without
`REDIS_URL`, the web server keeps sessions and the gateway keeps refresh tokens in memory. Telemetry is already
off without `OTEL_EXPORTER_OTLP_ENDPOINT`. Only Postgres and the document store are needed.

## Decision

- **`npm run local` runs the eight processes as ordinary programs**, on `127.0.0.1`, against a Postgres installed
  on the computer (15 or later). `npm run local:setup` prepares that Postgres once: the `brokerflow` database and
  the six roles and schemas that `deploy/podman/postgres/init.sh` creates for the containers.
- **Two changes in the services, both off unless set:**
  - `HOST`: the address to listen on, in the Node, Go and Python kits. Unset, every interface, as before.
  - `DOCUMENTS_DIR`: compliance-node keeps documents in this folder instead of MinIO.
- **The launcher is a plain Node script** (`tools/local.mjs`), with no new packages. It builds, starts the
  services in three layers (domain services, gateway, web server), waits for each layer's `/readyz`, prefixes
  every log line with its service's name, and stops everything on Ctrl+C or when any service exits.
- **Containers stay the reference.** CI, Kubernetes and `npm run stack:up` use them unchanged.

## Alternatives considered

- **Turborepo `dev` tasks, or a package such as `concurrently`:** no start order or readiness, and the Go and
  Python services would need wrappers.
- **Installing Redis and MinIO too:** Redis has no supported Windows build, and the app already runs without
  both in development.
- **An in-process Postgres (PGlite, pg-mem):** the Go and Python services need a real server.
- **A Procfile runner (foreman, honcho):** another tool to install, and no start order either.

## Consequences

- No Redis: sessions and refresh tokens live in memory, so users sign in again after a restart.
- No MinIO: documents live in `.local/documents`. The MinIO code is exercised only in containers and tests.
- No telemetry: the integration tests that read traces from Jaeger don't apply to a local run.
- Postgres 15 locally, 16 in containers and CI: while local runs are supported, migrations keep to what 15 has.
  Sorting of text may follow the computer's locale.
- Setup creates six roles in the installed Postgres. Role names are shared by all its databases, so a role there
  already named `transactions`, `compliance`, `partner`, `commission`, `backoffice` or `property` gets the password
  from `.env`.
- Tested on Windows only. The launcher is plain Node and should work on Linux and macOS.
```

- [ ] **Step 2: README section** — append after the "Running one container at a time" section (at the end of that section, before the next `##` heading if any):

````markdown
## Running without containers

The app can also run as ordinary programs, with no Podman ([ADR-012](docs/adr/ADR-012-running-without-containers.md)).
It needs Node.js 22, Go 1.27, uv 0.13 (Python 3.12), and Postgres 15 or later running on this computer, with
`psql` on the PATH. `.env` at the repository root is the same as for the containers.

```sh
npm install
npm run local:setup   # once: the brokerflow database and the six service roles; psql asks for the postgres password
npm run local         # builds, then starts all eight processes; Ctrl+C stops them all
```

Open http://127.0.0.1:8080 (`WEB_PORT` in `.env`) and sign in as `coordinator`; the password is
`DEMO_USER_PASSWORD` in `.env`. Each service's log is also in `.local/logs/<service>.log`. Run `npm run local:setup`
again after changing a password in `.env`.

| Left out | Instead |
|---|---|
| Redis | Sessions and refresh tokens are kept in memory: sign in again after a restart |
| MinIO | Documents are kept in `.local/documents` |
| Jaeger, Prometheus, Grafana and the collector | No traces or metrics |

Postgres somewhere else: set `PGHOST` and `PGPORT` (and `PGUSER` for setup). Ports 9101–9106, `WEB_PORT` and
`GATEWAY_PORT` must be free on 127.0.0.1, so stop the container stack first (`npm run stack:down`).
````

- [ ] **Step 3: README Commands rows** — in the Commands table, after the `npm run stack:ps / stack:logs` row add:

```markdown
| `npm run local:setup` / `npm run local` | Prepare the installed Postgres once / run the app without containers ([below](#running-without-containers)) |
```

- [ ] **Step 4: README ADR list** — after item 11 (`[documents through the gateway]…`) add:

```markdown
12. [running without containers](docs/adr/ADR-012-running-without-containers.md)
```

- [ ] **Step 5: Tidy the spec's line wrap** — in `docs/plans/2026-12-18-run-without-containers-design.md`, the item
"2. **A `HOST` setting** …" becomes:

```markdown
2. **A `HOST` setting** in the Node kit's `listen` (used by all five Node processes), the Go kit's `Run`, and
   partner-python's `main`. When it's set, the service listens there only; without it, on all interfaces, as now.
   Locally this avoids a Windows firewall prompt for each program and leaves the network out. On this computer
   another program owns `[::]:8080`, so without it the web server couldn't start at all.
```

- [ ] **Step 6: Check the links**

Run: `grep -n "ADR-012\|running-without-containers" README.md tools/README.md` → the section link, the Commands row link and the ADR list item; each target file exists.

- [ ] **Step 7: Commit**

```sh
git add README.md docs/adr/ADR-012-running-without-containers.md docs/plans/2026-12-18-run-without-containers-design.md
git commit -m "docs: running without containers (README, ADR-012)"
```

---

### Task 7: Verification

No code unless something fails (then fix it test-first and commit). Every process and folder here is started or
created by this task; stop and remove exactly those, and nothing else.

**Interfaces:** consumes everything above.

- [ ] **Step 1: A `.env` for the worktree** — made before Task 1 by `npm run env:generate`. If it is missing, run that again (random values; never print them).

- [ ] **Step 2: A throwaway Postgres cluster** (the installed 15.13 binaries, not the `postgresql-x64-15` service, whose superuser password only the user has). In Git Bash, with `S` = the session scratchpad folder:

```sh
S="C:/Users/rishi/AppData/Local/Temp/claude/s/003399841342/scratchpad/pg-local"
mkdir -p "$S"
node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))" > "$S/pw"
initdb -D "$S/data" -U postgres --auth=scram-sha-256 --pwfile="$S/pw" --encoding=UTF8 > "$S/initdb.log"
pg_ctl -D "$S/data" -o "-p 55433 -c listen_addresses=127.0.0.1" -l "$S/pg.log" -w start
```

Expected: `server started`.

- [ ] **Step 3: The setup SQL on a real server** (this sets the test passwords from `local-config.test.mjs`):

```sh
PG_SCRATCH_ADMIN_URL="postgresql://postgres:$(cat "$S/pw")@127.0.0.1:55433/postgres" node --test tools/local-config.test.mjs
```

Expected: every test passes, none skipped.

- [ ] **Step 4: `npm run local:setup`, twice** (restores the passwords from `.env`):

```sh
PGPORT=55433 PGPASSWORD="$(cat "$S/pw")" npm run local:setup
PGPORT=55433 PGPASSWORD="$(cat "$S/pw")" npm run local:setup
```

Expected: both print `Done. Start the app with: npm run local`.

- [ ] **Step 5: `npm run local`** — run in the background: `PGPORT=55433 npm run local`. Wait for
`BrokerFlow is running: http://127.0.0.1:<WEB_PORT>` (`WEB_PORT` and `GATEWAY_PORT` from the worktree `.env`). If
8080 or 8081 is busy (the user's container stack), move `WEB_PORT`/`GATEWAY_PORT` in the worktree `.env` to free
ports such as 18080/18081 and start again; never stop the user's stack. If 9101–9106 are busy, stop and ask the
user. Then check: `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:<WEB_PORT>/readyz` → `200`, and
`netstat -ano | grep -E ":(<WEB_PORT>|<GATEWAY_PORT>|910[1-6]) .*LISTENING"` shows only `127.0.0.1:` addresses.

- [ ] **Step 6: Integration tests, without the tracing ones** (from `tests/integration`):

```sh
STACK_URL=http://127.0.0.1:<GATEWAY_PORT> WEB_URL=http://127.0.0.1:<WEB_PORT> NODE_OPTIONS=--experimental-vm-modules npx jest --runInBand --testPathIgnorePatterns tracing.test
```

Expected: every suite passes. Report how many tests ran, and that `tracing.test.ts` was left out because tracing is off.

- [ ] **Step 7: Cypress** (from the root): `CYPRESS_BASE_URL=http://127.0.0.1:<WEB_PORT> npm run e2e -w @brokerflow/tests-cypress`.
Expected: all specs pass, including uploading and downloading documents; afterwards `.local/documents/transactions/` holds files.

- [ ] **Step 8: A crash stops everything** — find the PID of `property-go.exe` (`tasklist //FI "IMAGENAME eq property-go.exe"`) and `taskkill //PID <pid> //F`.
Expected in the launcher's output: `property-go exited by itself (code 1). Its last log lines:` and the launcher exits 1. Then
`tasklist` shows none of `transaction-go.exe`, `backoffice-go.exe`, `property-go.exe`, and none of the launcher's node or python processes (`netstat` shows nothing listening on 8080/8081/9101–9106 that this run started).

- [ ] **Step 9: Stop the throwaway cluster and remove it**

```sh
pg_ctl -D "$S/data" -m fast stop
rm -rf "$S"
```

- [ ] **Step 10: Full checks without the Turbo cache** — with the Podman API forwarder running and `DOCKER_HOST` set as for any `npm test` here:

```sh
npx turbo run test --force --concurrency=2
npx turbo run lint --force && npm run lint:tools
npm run test:tools
```

Expected: every package passes (read `Cached: 0`), lint clean, tool tests pass.

- [ ] **Step 11: The container stack still works** — build and start a private compose project with its own ports
(never the user's `brokerflow` project), run the integration suite against it, then take it down with its volumes.
Its env file is the worktree `.env` with every published port moved (check first that the 2xxxx ports are free):

```sh
S2="C:/Users/rishi/AppData/Local/Temp/claude/s/003399841342/scratchpad/bfrwc"
mkdir -p "$S2"
sed -E -e 's/^WEB_PORT=.*/WEB_PORT=28080/' -e 's/^GATEWAY_PORT=.*/GATEWAY_PORT=28081/' \
  -e 's/^GRAFANA_PORT=.*/GRAFANA_PORT=23000/' -e 's/^JAEGER_PORT=.*/JAEGER_PORT=26686/' \
  -e 's/^PROMETHEUS_PORT=.*/PROMETHEUS_PORT=29090/' -e 's/^MINIO_CONSOLE_PORT=.*/MINIO_CONSOLE_PORT=29001/' \
  -e 's/^POSTGRES_PORT=.*/POSTGRES_PORT=25432/' .env > "$S2/env"
podman compose -p bfrwc --env-file "$S2/env" up -d --build --wait --wait-timeout 600
STACK_URL=http://127.0.0.1:28081 WEB_URL=http://127.0.0.1:28080 JAEGER_URL=http://127.0.0.1:26686 npm run test:stack -w @brokerflow/tests-integration
podman compose -p bfrwc --env-file "$S2/env" down --volumes
rm -rf "$S2"
```

Expected: the whole suite passes (147 tests), tracing included.

- [ ] **Step 12: Ask the user for the real check** — the user runs, in this worktree, `npm run local:setup` (psql asks
for their `postgres` password) and then `npm run local`, and signs in. Report the results of steps 3–11 first.
