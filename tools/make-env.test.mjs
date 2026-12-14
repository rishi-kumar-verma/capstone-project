import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { generateEnv, randomValue } from "./make-env.mjs";

test("replaces every dev-only value and keeps everything else", () => {
  const out = generateEnv("# comment\nAPP_ENV=development\nJWT_SECRET=dev-only-x\nWEB_PORT=8080\n", (key) => `r-${key}`);
  assert.equal(out, "# comment\nAPP_ENV=development\nJWT_SECRET=r-JWT_SECRET\nWEB_PORT=8080\n");
});

test("random values are long hex strings, different each time", () => {
  const a = randomValue();
  assert.match(a, /^[0-9a-f]{48}$/);
  assert.notEqual(a, randomValue());
});

test("the committed .env.example marks every secret dev-only, and generation removes them all", () => {
  const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  for (const key of ["POSTGRES_PASSWORD", "REDIS_PASSWORD", "MINIO_ROOT_PASSWORD", "JWT_SECRET", "SESSION_SECRET", "DEMO_USER_PASSWORD", "GRAFANA_ADMIN_PASSWORD"]) {
    assert.match(example, new RegExp(`^${key}=dev-only-`, "m"), key);
  }
  const generated = generateEnv(example);
  assert.doesNotMatch(generated, /=dev-only-/);
  assert.match(generated, /^JWT_SECRET=[0-9a-f]{48}$/m);
});
