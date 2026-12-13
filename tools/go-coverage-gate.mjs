#!/usr/bin/env node
// Fails when total Go statement coverage in a profile is below a threshold.
// Usage: node tools/go-coverage-gate.mjs coverage.out 70 [--integration postgres.go,...]
// Generated code (any path containing /gen/) and cmd/ entrypoints are excluded.
// Files listed with --integration need a database: they are excluded (with a notice) when
// TEST_DATABASE_URL is not set, and counted when it is (always the case in CI).
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const integrationIdx = args.indexOf("--integration");
const integration = integrationIdx >= 0 ? args.splice(integrationIdx, 2)[1].split(",") : [];
const [profile = "coverage.out", thresholdArg = "70"] = args;
const threshold = Number(thresholdArg);
const skipIntegration = integration.length > 0 && !process.env.TEST_DATABASE_URL;
if (skipIntegration) {
  console.log(`TEST_DATABASE_URL not set: excluding integration files ${integration.join(", ")}`);
}
const lines = readFileSync(profile, "utf8").split(/\r?\n/).slice(1).filter(Boolean);

let total = 0;
let covered = 0;
for (const line of lines) {
  // format: path/file.go:startLine.startCol,endLine.endCol numStatements hitCount
  const match = line.match(/^(.+?):\S+ (\d+) (\d+)$/);
  if (!match) continue;
  const [, file, statements, hits] = match;
  if (file.includes("/gen/") || file.includes("/cmd/")) continue;
  if (skipIntegration && integration.some((name) => file.endsWith(`/${name}`))) continue;
  total += Number(statements);
  if (Number(hits) > 0) covered += Number(statements);
}

const pct = total === 0 ? 100 : (covered / total) * 100;
console.log(`Go coverage: ${pct.toFixed(1)}% (threshold ${threshold}%)`);
if (pct < threshold) {
  console.error(`Coverage ${pct.toFixed(1)}% is below ${threshold}%`);
  process.exit(1);
}
