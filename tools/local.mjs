#!/usr/bin/env node
// Runs BrokerFlow without containers (ADR-012). Once per computer: `npm run local:setup`. Then: `npm run local`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DATABASE, SERVICES, commandFor, databaseTarget, layersOf, missingSettings, parseEnv, portOf, serviceEnv, setupSql, withEnvironment } from "./local-config.mjs";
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
  // A variable in the environment wins over .env, as in compose and the tests.
  const settings = withEnvironment(parseEnv(readFileSync(file, "utf8")), process.env);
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
    // Set in the environment, not in the script: \connect starts a new session. Hides the NOTICE per role on a rerun.
    const options = [process.env.PGOPTIONS, "-c client_min_messages=warning"].filter(Boolean).join(" ");
    const result = spawnSync("psql", ["-X", "-q", "-h", host, "-p", String(port), "-U", user, "-d", "postgres", "-f", file], {
      stdio: "inherit",
      env: { ...process.env, PGOPTIONS: options },
    });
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
  if (result.error?.code === "ENOENT") throw new LocalError(`${what} failed: ${command} is not on the PATH. Install it, then run again.`);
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
  try {
    const started = await supervisor.startLayers(layersOf(services), { readyUrl: (s) => `http://127.0.0.1:${s.port}/readyz` });
    if (started) {
      const web = services.find((s) => s.name === "web-server").port;
      console.log(`\nBrokerFlow is running: http://127.0.0.1:${web}`);
      console.log("Sign in as coordinator (or agent, compliance, finance, office, broker, admin). The password is DEMO_USER_PASSWORD in .env.");
      console.log("Logs are in .local/logs. Press Ctrl+C to stop.\n");
    }
  } catch (error) {
    supervisor.stop(1); // Children may be running; do not leave them holding their ports.
    throw error;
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
