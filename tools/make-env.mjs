#!/usr/bin/env node
// `npm run env:generate`: writes .env from .env.example, replacing every dev-only- default with a
// random value. An existing .env is never touched. Values are not printed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Random value for a key: hex, which every consumer accepts (Postgres, Redis, URLs, JWT keys). */
export function randomValue(bytes = 24) {
  return randomBytes(bytes).toString("hex");
}

/** .env.example text with each `KEY=dev-only-...` value replaced by random(KEY). */
export function generateEnv(example, random = () => randomValue()) {
  return example
    .split(/\r?\n/)
    .map((line) => {
      const match = /^([A-Z0-9_]+)=dev-only-.*$/.exec(line);
      return match ? `${match[1]}=${random(match[1])}` : line;
    })
    .join("\n");
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const target = join(root, ".env");
  if (existsSync(target)) {
    console.log(".env already exists; leaving it as is.");
  } else {
    writeFileSync(target, generateEnv(readFileSync(join(root, ".env.example"), "utf8")), { mode: 0o600 });
    console.log("Wrote .env with random secrets. Sign in with the password stored there as DEMO_USER_PASSWORD.");
  }
}
