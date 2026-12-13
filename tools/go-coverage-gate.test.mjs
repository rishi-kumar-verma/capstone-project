import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { evaluate, parseArgs } from "./go-coverage-gate.mjs";

// Go cover profile lines: file:start,end statements hits
const profile = [
  "mode: set",
  "brokerflow/svc/internal/domain/a.go:1.1,2.2 9 1", // domain: 9 of 10 covered
  "brokerflow/svc/internal/domain/a.go:3.1,4.2 1 0",
  "brokerflow/svc/internal/handler/h.go:1.1,2.2 6 1", // handler: 6 of 10 covered
  "brokerflow/svc/internal/handler/h.go:3.1,4.2 4 0",
  "brokerflow/svc/internal/store/postgres.go:1.1,2.2 10 0", // integration file
  "brokerflow/contracts/gen/x/x.go:1.1,2.2 50 0", // generated: always excluded
  "brokerflow/svc/cmd/svc/main.go:1.1,2.2 5 0", // entrypoint: always excluded
  "brokerflow/platform/observability/testsupport/postgres.go:1.1,2.2 7 0", // test helper: always excluded
].join("\n");

describe("go coverage gate", () => {
  it("parses thresholds, critical paths and integration files", () => {
    assert.deepEqual(parseArgs(["coverage.out", "80", "--critical", "internal/domain=90", "--integration", "postgres.go"]), {
      profile: "coverage.out",
      threshold: 80,
      critical: [{ path: "internal/domain", threshold: 90 }],
      integration: ["postgres.go"],
    });
  });

  it("counts integration files unless container tests are skipped", () => {
    const counted = evaluate(profile, { threshold: 0, critical: [], integration: ["postgres.go"] }, {});
    assert.equal(counted.overall.toFixed(1), "50.0"); // 15 of 30
    const skipped = evaluate(profile, { threshold: 0, critical: [], integration: ["postgres.go"] }, { SKIP_CONTAINER_TESTS: "true" });
    assert.equal(skipped.overall.toFixed(1), "75.0"); // 15 of 20
  });

  it("passes when overall and every critical path meet their thresholds", () => {
    const result = evaluate(profile, { threshold: 70, critical: [{ path: "internal/domain", threshold: 90 }], integration: ["postgres.go"] }, { SKIP_CONTAINER_TESTS: "true" });
    assert.deepEqual(result.failures, []);
  });

  it("fails on a critical path below its threshold even when overall passes", () => {
    const result = evaluate(profile, { threshold: 70, critical: [{ path: "internal/handler", threshold: 90 }], integration: ["postgres.go"] }, { SKIP_CONTAINER_TESTS: "true" });
    assert.equal(result.failures.length, 1);
    assert.match(result.failures[0], /internal\/handler 60\.0% is below 90%/);
  });

  it("fails when a critical path matches no statements (typo guard)", () => {
    const result = evaluate(profile, { threshold: 0, critical: [{ path: "internal/nothing", threshold: 90 }], integration: [] }, {});
    assert.match(result.failures[0], /matched no statements/);
  });

  it("runs as a CLI and exits non-zero on failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gate-"));
    const file = join(dir, "coverage.out");
    writeFileSync(file, profile);
    const { spawnSync } = await import("node:child_process");
    const gate = new URL("./go-coverage-gate.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
    const ok = spawnSync(process.execPath, [gate, file, "40"], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const bad = spawnSync(process.execPath, [gate, file, "90"], { encoding: "utf8" });
    assert.equal(bad.status, 1);
  });
});
