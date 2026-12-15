// Company networks often block or re-sign every registry but Docker Hub, so the stack uses no other.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildPlan } from "./build-images.mjs";
import { parse } from "yaml";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const compose = read("compose.yaml");

/** Images a Containerfile pulls: every FROM and COPY --from that is not scratch or an earlier stage. */
function pulledImages(text) {
  const stages = new Set(["scratch"]);
  const images = [];
  for (const [instruction, ...words] of text.split("\n").map((line) => line.trim().split(" "))) {
    const copyFrom = words.find((word) => word.startsWith("--from="));
    const image = instruction === "FROM" ? words[0] : instruction === "COPY" && copyFrom?.slice("--from=".length);
    if (image && !stages.has(image)) images.push(image);
    if (instruction === "FROM" && words[1] === "AS") stages.add(words[2]);
  }
  return images;
}

test("every image the stack pulls comes from Docker Hub", () => {
  const built = buildPlan(compose, {}).flatMap(({ file }) => pulledImages(read(file)).map((image) => `${file}: ${image}`));
  const pulled = Object.entries(parse(compose, { merge: true }).services)
    .filter(([, service]) => !service.build)
    .map(([name, service]) => `compose.yaml ${name}: ${service.image}`);
  assert.ok(built.length > 0 && pulled.length > 0);
  assert.deepEqual([...built, ...pulled].filter((line) => !line.includes(": docker.io/")), []);
});
