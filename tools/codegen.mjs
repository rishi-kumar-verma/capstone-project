#!/usr/bin/env node
// Regenerates packages/contracts-{go,py,ts} from idl/*.thrift with the pinned Thrift compiler image.
// Usage: pnpm codegen            (uses podman, falls back to docker)
//        CONTAINER_ENGINE=docker pnpm codegen
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const THRIFT_VERSION = "0.25.0";
const IMAGE = `localhost/brokerflow/thrift:${THRIFT_VERSION}`;
const root = resolve(import.meta.dirname, "..");

const targets = {
  go: { dir: "packages/contracts-go/gen", gen: "go:package_prefix=brokerflow/contracts/gen/,skip_remote" },
  py: { dir: "packages/contracts-py/src", clean: "packages/contracts-py/src/brokerflow_contracts", gen: "py" },
  ts: { dir: "packages/contracts-ts/gen", gen: "js:node,es6,ts" },
};

const DO_NOT_EDIT = `# Generated code — DO NOT EDIT

Everything in this folder is generated from \`idl/*.thrift\` by \`pnpm codegen\`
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

const idlFiles = readdirSync(join(root, "idl")).filter((f) => f.endsWith(".thrift")).sort();
const script = idlFiles
  .flatMap((f) =>
    Object.values(targets).map((t) => `thrift --gen ${t.gen} -out ${t.dir} idl/${f}`),
  )
  .join(" && ");

console.log(`Generating ${idlFiles.length} IDL files with ${ce}...`);
run(ce, ["run", "--rm", "-v", `${root}:/work`, "-w", "/work", "--entrypoint", "sh", IMAGE, "-c", script]);

writeFileSync(join(root, targets.go.dir, "README.md"), DO_NOT_EDIT);
writeFileSync(join(root, targets.py.clean, "README.md"), DO_NOT_EDIT);
writeFileSync(join(root, targets.ts.dir, "README.md"), DO_NOT_EDIT);
console.log("Done.");
