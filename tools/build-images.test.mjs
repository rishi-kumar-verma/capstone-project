import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildPlan, commandFor, interpolate, parseArgs } from "./build-images.mjs";

describe("interpolate", () => {
  it("uses the environment, then the default", () => {
    assert.equal(interpolate("a:${V:-1.0}", {}), "a:1.0");
    assert.equal(interpolate("a:${V:-1.0}", { V: "2.0" }), "a:2.0");
    assert.equal(interpolate("a:${V:-1.0}", { V: "" }), "a:1.0");
    assert.equal(interpolate("${V}-$$", {}), "-$");
  });
});

describe("buildPlan", () => {
  it("lists every built service of the real compose.yaml with the tag compose expects", () => {
    const plan = buildPlan(readFileSync(new URL("../compose.yaml", import.meta.url), "utf8"), {});
    assert.deepEqual(plan.map((i) => i.service).sort(), [
      "backoffice-go",
      "commission-node",
      "compliance-node",
      "contract-tests",
      "gateway",
      "partner-python",
      "postgres",
      "property-go",
      "transaction-go",
      "web-server",
    ]);
    const gateway = plan.find((i) => i.service === "gateway");
    assert.deepEqual(gateway, {
      service: "gateway",
      context: ".",
      file: "platform/gateway/Containerfile",
      tag: "localhost/brokerflow/gateway:0.2.0",
    });
    assert.equal(plan.find((i) => i.service === "postgres").file, "deploy/podman/postgres/Containerfile");
  });

  it("follows BROKERFLOW_VERSION and string build contexts", () => {
    const compose = "services:\n  a:\n    build: ./a\n    image: x/a:${BROKERFLOW_VERSION:-0.1.0}\n  b:\n    image: redis\n";
    assert.deepEqual(buildPlan(compose, { BROKERFLOW_VERSION: "9.9.9" }), [
      { service: "a", context: "./a", file: "a/Containerfile", tag: "x/a:9.9.9" },
    ]);
    assert.throws(() => buildPlan("services:\n  a:\n    build: .\n"), /needs an image name/);
  });
});

describe("commandFor", () => {
  const item = { service: "a", context: ".", file: "a/Containerfile", tag: "x/a:1" };
  it("builds with buildah or podman", () => {
    assert.deepEqual(commandFor("buildah", item), ["buildah", ["bud", "--layers", "-f", "a/Containerfile", "-t", "x/a:1", "."]]);
    assert.deepEqual(commandFor("podman", item), ["podman", ["build", "-f", "a/Containerfile", "-t", "x/a:1", "."]]);
    assert.throws(() => commandFor("docker", item), /unknown engine/);
  });
});

describe("parseArgs", () => {
  it("keeps every named service, with or without --engine", () => {
    assert.deepEqual(parseArgs([]), { engine: "podman", list: false, services: [] });
    assert.deepEqual(parseArgs(["gateway"]), { engine: "podman", list: false, services: ["gateway"] });
    assert.deepEqual(parseArgs(["gateway", "web-server"]).services, ["gateway", "web-server"]);
    assert.deepEqual(parseArgs(["--engine", "buildah", "gateway"]), { engine: "buildah", list: false, services: ["gateway"] });
    assert.deepEqual(parseArgs(["gateway", "--engine", "buildah", "--list"]), { engine: "buildah", list: true, services: ["gateway"] });
  });
});
