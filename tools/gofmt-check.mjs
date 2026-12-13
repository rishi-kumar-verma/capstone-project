#!/usr/bin/env node
// Fails when gofmt would change any Go file in the current package (generated code excluded).
import { execFileSync } from "node:child_process";

const out = execFileSync("gofmt", ["-l", "."], { encoding: "utf8" });
const files = out
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((f) => !f.replaceAll("\\", "/").includes("gen/"));
if (files.length > 0) {
  console.error(`gofmt would reformat:\n  ${files.join("\n  ")}\nRun: gofmt -w .`);
  process.exit(1);
}
