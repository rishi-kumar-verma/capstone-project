// Health checks must work on every engine. Podman 4's Docker-compatible API (CI's runner) splits a
// health check's arguments on spaces, so an exec-form ("CMD") check may not have an argument with a
// space in it: inline code like `node -e "fetch(...)"` breaks. Run a script instead (the service kits
// ship one: platform/observability/node/dist/healthcheck.js, python -m brokerflow_observability.healthcheck).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function containerfiles(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return containerfiles(path);
    return entry.name === "Containerfile" ? [path] : [];
  });
}

test("compose health checks have no argument with a space", () => {
  const compose = parse(readFileSync(join(root, "compose.yaml"), "utf8"), { merge: true });
  const checked = [];
  for (const [name, service] of Object.entries(compose.services)) {
    const check = service.healthcheck?.test;
    if (!Array.isArray(check) || check[0] !== "CMD") continue;
    checked.push(name);
    for (const arg of check.slice(1)) assert.ok(!/\s/.test(arg), `${name}: health check argument "${arg}" has a space`);
  }
  assert.ok(checked.includes("gateway") && checked.includes("partner-python"), `checked ${checked.join(", ")}`);
});

test("Containerfile health checks have no argument with a space", () => {
  const files = ["apps", "platform", "services", "deploy"].flatMap(containerfiles);
  let checks = 0;
  for (const file of files) {
    const text = readFileSync(join(root, file), "utf8").replace(/\\\r?\n\s*/g, " ");
    for (const match of text.matchAll(/^HEALTHCHECK\b.*?\bCMD\s+(\[.*\])\s*$/gm)) {
      checks += 1;
      for (const arg of JSON.parse(match[1])) assert.ok(!/\s/.test(arg), `${file}: health check argument "${arg}" has a space`);
    }
  }
  assert.ok(checks >= 8, `found ${checks} HEALTHCHECK instructions`);
});
