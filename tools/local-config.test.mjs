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
  withEnvironment,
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

test("serviceEnv: Python output is unbuffered, as in its container; Node and Go are left alone", () => {
  assert.equal(envOf("partner-python").PYTHONUNBUFFERED, "1");
  assert.equal(envOf("partner-python").DATABASE_URL, "postgresql://partner:pw-partner@127.0.0.1:5432/brokerflow?sslmode=disable");
  assert.equal(envOf("gateway").PYTHONUNBUFFERED, undefined);
  assert.equal(envOf("transaction-go").PYTHONUNBUFFERED, undefined);
});

test("withEnvironment: a non-empty environment value wins over .env", () => {
  const merged = withEnvironment({ WEB_PORT: "8080", JWT_SECRET: "from-file" }, { WEB_PORT: "18080" });
  assert.deepEqual(merged, { WEB_PORT: "18080", JWT_SECRET: "from-file" });
});

test("withEnvironment: an empty environment value does not hide .env", () => {
  assert.equal(withEnvironment({ WEB_PORT: "8080" }, { WEB_PORT: "" }).WEB_PORT, "8080");
});

test("withEnvironment: only the launcher's own keys are taken from the environment", () => {
  const merged = withEnvironment({ APP_ENV: "development" }, { APP_ENV: "production", PATH: "/bin", GATEWAY_PORT: "1", PARTNER_DB_PASSWORD: "x" });
  assert.deepEqual(merged, { APP_ENV: "development", GATEWAY_PORT: "1", PARTNER_DB_PASSWORD: "x" });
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

test("commission-node gets its role's database and the addresses of the services it calls", () => {
  const env = envOf("commission-node");
  assert.equal(env.DATABASE_URL, "postgresql://commission:pw-commission@127.0.0.1:5432/brokerflow?sslmode=disable");
  assert.equal(env.TRANSACTION_GO_URL, "http://127.0.0.1:9101/thrift");
  assert.equal(env.PROPERTY_GO_URL, "http://127.0.0.1:9106/thrift");
  assert.equal(env.COMPLIANCE_NODE_URL, "http://127.0.0.1:9102/thrift");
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
    assert.ok(sql.includes(`ALTER ROLE ${role} IN DATABASE brokerflow SET search_path = ${role};`), role);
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
      const result = spawnSync("psql", ["-X", "-q", "-At", "-d", url, ...args], { encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    // One -c per query: psql prints only the last result of a -c that holds several.
    const snapshot = () =>
      psql(urlFor("brokerflow"), [
        "-c",
        `SELECT rolname, rolcanlogin FROM pg_roles WHERE rolname = ANY('{${ROLES}}') ORDER BY rolname`,
        "-c",
        `SELECT nspname, nspowner::regrole, nspacl FROM pg_namespace WHERE nspname = ANY('{${ROLES},public}') ORDER BY nspname`,
        "-c",
        `SELECT r.rolname, d.datname, s.setconfig FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole LEFT JOIN pg_database d ON d.oid = s.setdatabase WHERE r.rolname = ANY('{${ROLES}}') ORDER BY r.rolname, d.datname`,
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
      // search_path is set for brokerflow only: in another database the role keeps the server's default.
      const elsewhere = psql(urlFor("postgres", "transactions", "pw-transactions"), ["-c", "SHOW search_path"]);
      assert.notEqual(elsewhere, "transactions");
      assert.match(psql(urlFor("brokerflow"), ["-c", "SELECT count(*) FROM pg_roles WHERE rolconfig IS NOT NULL AND rolname = ANY('{" + ROLES + "}')"]), /^0$/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
