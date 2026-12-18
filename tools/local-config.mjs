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

/** The keys of .env that the launcher reads, and so lets the environment override, as compose and the tests do. */
const OVERRIDABLE_SETTINGS = [...REQUIRED_SETTINGS, "WEB_PORT", "GATEWAY_PORT"];

/** The parsed .env with the launcher's own keys replaced by non-empty values from `environment`. */
export function withEnvironment(settings, environment) {
  const merged = { ...settings };
  for (const key of OVERRIDABLE_SETTINGS) if (environment[key]) merged[key] = environment[key];
  return merged;
}

export function missingSettings(settings) {
  return REQUIRED_SETTINGS.filter((key) => !settings[key]);
}

/** The gateway's and the web server's ports follow GATEWAY_PORT and WEB_PORT, in the environment or else in .env, as the tests expect. */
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
  if (service.kind === "python") env.PYTHONUNBUFFERED = "1"; // as in the container, so the log shows lines at once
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
      `ALTER ROLE ${role} IN DATABASE ${DATABASE} SET search_path = ${role};`,
    );
  }
  return `${lines.join("\n")}\n`;
}
