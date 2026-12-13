import { describe, expect, it } from "@jest/globals";
import { compareIdl, errorsOnly, type Violation } from "./compat.js";
import { baselineIdl, currentIdl } from "./idl.js";

const REF = process.env.CONTRACT_BASELINE_REF ?? "origin/main";

describe(`IDL compatibility with ${REF}`, () => {
  it("changes nothing an older client or server could not read", () => {
    const baseline = baselineIdl(REF);
    if (!baseline) {
      console.log(`no baseline: ${REF} has no contracts/json yet; nothing to compare`);
      return;
    }
    const current = currentIdl();
    const found: Violation[] = [];
    for (const [file, before] of baseline) {
      const after = current.get(file);
      if (!after) {
        found.push({ file, path: file, rule: "removed-type", detail: "IDL file removed", level: "error" });
        continue;
      }
      found.push(...compareIdl(before, after, file.replace(/\.json$/, ".thrift")));
    }
    for (const warning of found.filter((v) => v.level === "warning")) console.warn(`${warning.file} ${warning.path}: ${warning.detail}`);
    expect(errorsOnly(found)).toEqual([]);
  });

  it("reads every current IDL file", () => {
    expect([...currentIdl().keys()].sort()).toEqual([
      "backoffice.json",
      "commission.json",
      "common.json",
      "compliance.json",
      "partner.json",
      "property.json",
      "transaction.json",
    ]);
  });
});
