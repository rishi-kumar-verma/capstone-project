#!/usr/bin/env node
// Fails when Go statement coverage in a profile is below its thresholds.
// Usage: node tools/go-coverage-gate.mjs coverage.out 80 [--critical internal/domain=90 ...] [--integration postgres.go,...]
//   - overall threshold: every package must reach it (doc quality gate: >= 80%).
//   - --critical <path>=<pct>: files whose path contains <path> must also reach <pct> (doc: critical logic >= 90%).
//   - --integration <files>: files that need a container runtime. They count normally, and are excluded
//     only when SKIP_CONTAINER_TESTS=true (their tests are skipped then). CI never sets it.
// Generated code (/gen/), cmd/ entrypoints and test helpers (/testsupport/) are always excluded.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function parseArgs(argv) {
  const args = [...argv];
  const critical = [];
  let integration = [];
  for (let i = 0; i < args.length; ) {
    if (args[i] === "--critical") {
      const [path, pct] = args[i + 1].split("=");
      critical.push({ path, threshold: Number(pct) });
      args.splice(i, 2);
    } else if (args[i] === "--integration") {
      integration = args[i + 1].split(",");
      args.splice(i, 2);
    } else {
      i++;
    }
  }
  const [profile = "coverage.out", threshold = "80"] = args;
  return { profile, threshold: Number(threshold), critical, integration };
}

export function evaluate(profileText, { threshold, critical, integration }, env = process.env) {
  const skipIntegration = env.SKIP_CONTAINER_TESTS === "true";
  const totals = new Map([["", { total: 0, covered: 0 }], ...critical.map((c) => [c.path, { total: 0, covered: 0 }])]);
  for (const line of profileText.split(/\r?\n/).slice(1)) {
    const match = line.match(/^(.+?):\S+ (\d+) (\d+)$/);
    if (!match) continue;
    const [, file, statements, hits] = match;
    if (file.includes("/gen/") || file.includes("/cmd/") || file.includes("/testsupport/")) continue;
    if (skipIntegration && integration.some((name) => file.endsWith(`/${name}`))) continue;
    for (const [path, bucket] of totals) {
      if (path !== "" && !file.includes(`/${path}/`)) continue;
      bucket.total += Number(statements);
      if (Number(hits) > 0) bucket.covered += Number(statements);
    }
  }
  const pct = ({ total, covered }) => (total === 0 ? 100 : (covered / total) * 100);
  const overall = pct(totals.get(""));
  const failures = [];
  if (overall < threshold) failures.push(`overall ${overall.toFixed(1)}% is below ${threshold}%`);
  const lines = [`Go coverage: ${overall.toFixed(1)}% (threshold ${threshold}%)`];
  for (const { path, threshold: min } of critical) {
    const bucket = totals.get(path);
    if (bucket.total === 0) {
      failures.push(`critical path ${path} matched no statements`);
      continue;
    }
    const value = pct(bucket);
    lines.push(`  critical ${path}: ${value.toFixed(1)}% (threshold ${min}%)`);
    if (value < min) failures.push(`critical path ${path} ${value.toFixed(1)}% is below ${min}%`);
  }
  if (skipIntegration && integration.length > 0) {
    lines.push(`  SKIP_CONTAINER_TESTS=true: excluded ${integration.join(", ")}`);
  }
  return { overall, failures, report: lines.join("\n") };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const options = parseArgs(process.argv.slice(2));
  const result = evaluate(readFileSync(options.profile, "utf8"), options);
  console.log(result.report);
  if (result.failures.length > 0) {
    for (const failure of result.failures) console.error(`Coverage gate: ${failure}`);
    process.exit(1);
  }
}
