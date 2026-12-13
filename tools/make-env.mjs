#!/usr/bin/env node
// Creates deploy/podman/.env from .env.example, filling empty secrets with random values.
// An existing .env is never touched. Secret values are not printed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const example = join(root, "deploy/podman/.env.example");
const target = join(root, "deploy/podman/.env");

if (existsSync(target)) {
  console.log("deploy/podman/.env already exists; leaving it as is.");
  process.exit(0);
}

const generators = {
  DEMO_USER_PASSWORD: () => randomBytes(9).toString("base64url").replace(/[-_]/g, "x"),
};
const isSecret = (key) => /(_PASSWORD|_SECRET)$/.test(key);

const filled = readFileSync(example, "utf8")
  .split(/\r?\n/)
  .map((line) => {
    const match = /^([A-Z0-9_]+)=$/.exec(line);
    if (!match || !isSecret(match[1])) return line;
    const generate = generators[match[1]] ?? (() => randomBytes(24).toString("hex"));
    return `${match[1]}=${generate()}`;
  })
  .join("\n");

writeFileSync(target, filled, { mode: 0o600 });
console.log("Wrote deploy/podman/.env with generated secrets.");
console.log("Sign in to the web app with the password stored there as DEMO_USER_PASSWORD.");
