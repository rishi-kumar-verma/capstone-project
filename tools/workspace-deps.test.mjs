// Turbo decides from package.json which packages a task depends on. A Go or Python package that uses another
// workspace package through go.mod or pyproject.toml, without naming it in package.json, gets a cached result that
// is out of date as soon as that package changes: a contract change once reached main with a test that no longer
// compiled, while every local run replayed an old pass.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (dir, file) => readFileSync(join(root, dir, file), "utf8");
const toKey = (path) => relative(root, path).split("\\").join("/");

/** Workspace folders from the root package.json, relative to the root. */
function workspaces() {
  return JSON.parse(read(".", "package.json")).workspaces.flatMap((pattern) =>
    pattern.endsWith("/*")
      ? readdirSync(join(root, pattern.slice(0, -2)), { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && existsSync(join(root, pattern.slice(0, -2), entry.name, "package.json")))
          .map((entry) => posix.join(pattern.slice(0, -2), entry.name))
      : [pattern],
  );
}

/** Folders a go.mod points at with replace directives, single-line or in a block. */
function goReplacements(dir) {
  const text = read(dir, "go.mod");
  const lines = [...text.matchAll(/^replace\s*\(\n([\s\S]*?)^\)/gm)].flatMap((block) => block[1].split("\n"));
  lines.push(...[...text.matchAll(/^replace\s+([^(\n].*)$/gm)].map((line) => line[1]));
  return lines.filter((line) => line.includes("=>")).map((line) => toKey(resolve(root, dir, line.split("=>")[1].trim())));
}

/** Workspace members a pyproject.toml depends on, by their project name. */
function uvSources(dir) {
  const sources = read(dir, "pyproject.toml").split(/^\[tool\.uv\.sources\]$/m)[1]?.split(/^\[/m)[0] ?? "";
  return [...sources.matchAll(/^([\w.-]+)\s*=\s*\{\s*workspace\s*=\s*true\s*\}/gm)].map((match) => match[1]);
}

test("every Go and Python package names the workspace packages it uses in its package.json", () => {
  const dirs = workspaces();
  const npmName = new Map(dirs.map((dir) => [dir, JSON.parse(read(dir, "package.json")).name]));
  const pythonDir = new Map(
    dirs.filter((dir) => existsSync(join(root, dir, "pyproject.toml"))).map((dir) => [read(dir, "pyproject.toml").match(/^name = "(.+)"$/m)[1], dir]),
  );

  const uses = dirs.flatMap((dir) => [
    ...(existsSync(join(root, dir, "go.mod")) ? goReplacements(dir) : []).map((target) => [dir, target]),
    ...(existsSync(join(root, dir, "pyproject.toml")) ? uvSources(dir) : []).map((name) => [dir, pythonDir.get(name)]),
  ]);
  assert.ok(uses.length >= 9, `found only ${uses.length} uses: the parsing is broken`);

  const missing = uses
    .filter(([dir, target]) => {
      const pkg = JSON.parse(read(dir, "package.json"));
      return !{ ...pkg.dependencies, ...pkg.devDependencies }[npmName.get(target)];
    })
    .map(([dir, target]) => `${dir} uses ${target} (${npmName.get(target)})`);
  assert.deepEqual(missing, []);
});
