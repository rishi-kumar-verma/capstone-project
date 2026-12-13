import { describe, expect, it } from "@jest/globals";
import { common } from "@brokerflow/contracts";
import { allReady, healthStatus } from "./health.js";

const ok = async () => {};
const down = (message: string) => async () => {
  throw new Error(message);
};

describe("healthStatus", () => {
  it("is OK with no checks", async () => {
    const status = await healthStatus("svc", "1.0");
    expect(status.state).toBe(common.HealthState.OK);
    expect(status.checks).toEqual({});
  });

  it("reports a single check as dependencies", async () => {
    expect((await healthStatus("svc", "1.0", ok)).checks).toEqual({ dependencies: "ok" });
    const status = await healthStatus("svc", "1.0", down("refused"));
    expect(status.state).toBe(common.HealthState.DOWN);
    expect(status.checks).toEqual({ dependencies: "refused" });
  });

  it("reports named checks one by one, DOWN if any fails", async () => {
    const status = await healthStatus("svc", "1.0", { database: ok, documents: down("bucket missing") });
    expect(status.state).toBe(common.HealthState.DOWN);
    expect(status.checks).toEqual({ database: "ok", documents: "bucket missing" });
  });

  it("states non-Error failures as text", async () => {
    const status = await healthStatus("svc", "1.0", {
      odd: async () => {
        throw "plain";
      },
    });
    expect(status.checks).toEqual({ odd: "plain" });
  });
});

describe("allReady", () => {
  it("passes when every check passes", async () => {
    await expect(allReady({ a: ok, b: ok })()).resolves.toBeUndefined();
  });

  it("fails naming each failed check", async () => {
    await expect(allReady({ a: down("x"), b: ok, c: down("y") })()).rejects.toThrow("a: x; c: y");
  });
});
