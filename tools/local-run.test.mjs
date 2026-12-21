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
