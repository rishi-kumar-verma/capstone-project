// The IDL as JSON (contracts/json, written by `npm run codegen`), now and at a baseline git ref.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ThriftJson } from "./compat.js";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const JSON_DIR = "contracts/json";

const git = (args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** Current IDL JSON by file name (e.g. "transaction.json"). */
export function currentIdl(dir = fileURLToPath(new URL(`../../../${JSON_DIR}/`, import.meta.url))): Map<string, ThriftJson> {
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  return new Map(files.map((f) => [f, JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) as ThriftJson]));
}

/** IDL JSON at a git ref, or undefined when the ref (or contracts/json at that ref) does not exist. */
export function baselineIdl(ref: string): Map<string, ThriftJson> | undefined {
  let listing: string;
  try {
    listing = git(["ls-tree", "--name-only", `${ref}:${JSON_DIR}`]);
  } catch {
    return undefined;
  }
  const files = listing.split("\n").filter((f) => f.endsWith(".json"));
  if (files.length === 0) return undefined;
  return new Map(files.map((f) => [f, JSON.parse(git(["show", `${ref}:${JSON_DIR}/${f}`])) as ThriftJson]));
}
