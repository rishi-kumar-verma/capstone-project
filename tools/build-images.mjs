#!/usr/bin/env node
// Builds every image compose.yaml declares a `build` for, tagged as compose expects, so CI (and
// anyone) can build first and then start the stack with `podman compose up --no-build`.
//
//   node tools/build-images.mjs [--engine podman|buildah] [--list] [service ...]
//
// --engine buildah uses `buildah bud` (CI); the default is `podman build`. --list prints the plan.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Compose-style interpolation: ${VAR}, ${VAR:-default} and $$. */
export function interpolate(text, env) {
  return text.replace(/\$\$|\$\{[^}]*\}/g, (match) => {
    if (match === "$$") return "$";
    const [name, fallback] = match.slice(2, -1).split(/:?-/, 2);
    const value = env[name];
    return value === undefined || value === "" ? (fallback ?? "") : value;
  });
}

/** One entry per service with a `build`: where to build it and the tag compose will look for. */
export function buildPlan(composeText, env = {}) {
  const compose = parse(composeText, { merge: true });
  return Object.entries(compose.services ?? {})
    .filter(([, service]) => service.build)
    .map(([name, service]) => {
      const build = typeof service.build === "string" ? { context: service.build } : service.build;
      const context = build.context ?? ".";
      if (!service.image) throw new Error(`${name}: a built service needs an image name`);
      return {
        service: name,
        context,
        file: posix.join(context, build.dockerfile ?? "Containerfile"),
        tag: interpolate(service.image, env),
      };
    });
}

/** The build command line for an engine. */
export function commandFor(engine, item) {
  if (engine === "buildah") return ["buildah", ["bud", "--layers", "-f", item.file, "-t", item.tag, item.context]];
  if (engine === "podman") return ["podman", ["build", "-f", item.file, "-t", item.tag, item.context]];
  throw new Error(`unknown engine "${engine}" (podman or buildah)`);
}

/** The command line: [--engine podman|buildah] [--list] [service ...] */
export function parseArgs(argv) {
  const engineAt = argv.indexOf("--engine");
  const engine = engineAt >= 0 ? argv[engineAt + 1] : "podman";
  const services = argv.filter((a, i) => !a.startsWith("--") && (engineAt < 0 || i !== engineAt + 1));
  return { engine, list: argv.includes("--list"), services };
}

function main(argv) {
  const { engine, list, services } = parseArgs(argv);
  const plan = buildPlan(readFileSync(join(ROOT, "compose.yaml"), "utf8"), process.env).filter(
    (item) => services.length === 0 || services.includes(item.service),
  );
  if (list) {
    for (const item of plan) console.log(`${item.service}\t${item.tag}\t${item.file}`);
    return 0;
  }
  for (const item of plan) {
    const [cmd, args] = commandFor(engine, item);
    const started = Date.now();
    console.log(`\n==> ${item.service}: ${cmd} ${args.join(" ")}`);
    const result = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
    if (result.status !== 0) {
      console.error(`${item.service}: build failed (${result.error?.message ?? `exit ${result.status}`})`);
      return 1;
    }
    console.log(`<== ${item.service}: ${item.tag} in ${Math.round((Date.now() - started) / 1000)} s`);
  }
  console.log(`\nBuilt ${plan.length} images with ${engine}.`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
