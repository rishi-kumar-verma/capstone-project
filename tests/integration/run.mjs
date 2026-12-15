#!/usr/bin/env node
// `npm test` (every package) skips this suite unless STACK_URL is set; it needs the compose stack.
// `npm run test:integration` (root) passes --stack to run it against the local stack (src/env.ts finds it).
import { spawnSync } from "node:child_process";

if (!process.argv.includes("--stack") && !process.env.STACK_URL) {
  console.log("skipped: start the stack and set STACK_URL (or run `npm run test:integration`)");
  process.exit(0);
}
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} --experimental-vm-modules`.trim();
const jest = spawnSync("npx", ["jest", "--runInBand"], { stdio: "inherit", shell: process.platform === "win32" });
process.exit(jest.status ?? 1);
