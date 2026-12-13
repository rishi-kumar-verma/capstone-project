#!/usr/bin/env node
// Regenerates contracts/{go,python,node,json} from contracts/thrift/*.thrift with the pinned Thrift compiler image.
// contracts/json holds each IDL file as JSON (thrift --gen json): the contract tests read it, including at a
// baseline git ref, so they need no compiler.
// Usage: npm run codegen            (uses podman, falls back to docker)
//        CONTAINER_ENGINE=docker npm run codegen
import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const THRIFT_VERSION = "0.25.0";
const IMAGE = `localhost/brokerflow/thrift:${THRIFT_VERSION}`;
const root = resolve(import.meta.dirname, "..");
const IDL_DIR = "contracts/thrift";

const targets = {
  go: { dir: "contracts/go/gen", gen: "go:package_prefix=brokerflow/contracts/gen/,skip_remote" },
  py: { dir: "contracts/python/src", clean: "contracts/python/src/brokerflow_contracts", gen: "py" },
  ts: { dir: "contracts/node/gen", gen: "js:node,es6,ts" },
  json: { dir: "contracts/json", gen: "json" },
};

const DO_NOT_EDIT = `# Generated code — DO NOT EDIT

Everything in this folder is generated from \`contracts/thrift/*.thrift\` by \`npm run codegen\`
(Apache Thrift ${THRIFT_VERSION}). Change the IDL and regenerate instead. CI fails if
this folder differs from a fresh generation.
`;

function engine() {
  if (process.env.CONTAINER_ENGINE) return process.env.CONTAINER_ENGINE;
  for (const candidate of ["podman", "docker"]) {
    const probe = spawnSync(candidate, ["--version"], { stdio: "ignore", shell: false });
    if (probe.status === 0) return candidate;
  }
  throw new Error("Neither podman nor docker found on PATH.");
}

function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: "inherit", cwd: root });
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${result.status}`);
  }
}

const ce = engine();
const hasImage = spawnSync(ce, ["image", "inspect", IMAGE], { stdio: "ignore" }).status === 0;
if (!hasImage) {
  console.log(`Building ${IMAGE} (one-time, a few minutes)...`);
  run(ce, ["build", "-t", IMAGE, "-f", "tools/thrift/Containerfile", "tools/thrift"]);
}

for (const t of Object.values(targets)) {
  rmSync(join(root, t.clean ?? t.dir), { recursive: true, force: true });
  mkdirSync(join(root, t.dir), { recursive: true });
}

const idlFiles = readdirSync(join(root, IDL_DIR)).filter((f) => f.endsWith(".thrift")).sort();
const script = idlFiles
  .flatMap((f) =>
    Object.values(targets).map((t) => `thrift --gen ${t.gen} -out ${t.dir} ${IDL_DIR}/${f}`),
  )
  .join(" && ");

console.log(`Generating ${idlFiles.length} IDL files with ${ce}...`);
run(ce, ["run", "--rm", "-v", `${root}:/work`, "-w", "/work", "--entrypoint", "sh", IMAGE, "-c", script]);

// The Python generator also writes sample CLI scripts (*-remote). Nothing uses them, and their
// executable bit is lost on Windows checkouts, which broke the CI drift check.
for (const file of globSync(`${targets.py.clean}/**/*-remote`, { cwd: root })) rmSync(join(root, file));

writeFileSync(join(root, targets.go.dir, "README.md"), DO_NOT_EDIT);
writeFileSync(join(root, targets.py.clean, "README.md"), DO_NOT_EDIT);
writeFileSync(join(root, targets.ts.dir, "README.md"), DO_NOT_EDIT);
writeFileSync(join(root, targets.json.dir, "README.md"), DO_NOT_EDIT);
console.log("Done.");
