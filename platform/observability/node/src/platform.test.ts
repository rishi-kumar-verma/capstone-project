import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { common, HealthService } from "@brokerflow/contracts";
import Koa from "koa";
import request from "supertest";
import { correlationMiddleware, createServiceApp, callThrift, healthStatus, ThriftCallError, envInt, envString, requireEnv } from "./index.js";

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function start(ready?: () => Promise<void>): Promise<string> {
  const handler = { health: () => healthStatus("probe", "test", ready) };
  const app = createServiceApp({ processor: new HealthService.Processor(handler), ready });
  const server = app.listen(0);
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type HealthClient = InstanceType<typeof HealthService.Client>;

describe("thrift over http", () => {
  it("round-trips health through the generated client", async () => {
    const base = await start();
    const result = await callThrift(HealthService, `${base}/thrift`, (c: HealthClient) => c.health());
    expect(result.service).toBe("probe");
    expect(result.state).toBe(common.HealthState.OK);
  });

  it("reports DOWN with the failing dependency", async () => {
    const base = await start(async () => {
      throw new Error("db unreachable");
    });
    const result = await callThrift(HealthService, `${base}/thrift`, (c: HealthClient) => c.health());
    expect(result.state).toBe(common.HealthState.DOWN);
    expect(result.checks["dependencies"]).toBe("db unreachable");
  });

  it("rejects with a transport error when nothing listens", async () => {
    const call = callThrift(HealthService, "http://127.0.0.1:1/thrift", (c: HealthClient) => c.health());
    await expect(call).rejects.toBeInstanceOf(ThriftCallError);
    await expect(call).rejects.toMatchObject({ kind: "transport" });
  });

  it("rejects with a timeout when the call takes too long", async () => {
    const base = await start();
    const call = callThrift(HealthService, `${base}/thrift`, () => new Promise<never>(() => undefined), {
      timeoutMs: 20,
    });
    await expect(call).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("probes and request ids", () => {
  it("serves healthz, readyz and echoes X-Request-Id", async () => {
    const base = await start(async () => {
      throw new Error("down");
    });
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/readyz`)).status).toBe(503);
    const res = await fetch(`${base}/healthz`, { headers: { "X-Request-Id": "abc" } });
    expect(res.headers.get("x-request-id")).toBe("abc");
    const generated = await fetch(`${base}/healthz`);
    expect(generated.headers.get("x-request-id")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("readyz is ok without a ready check", async () => {
    const base = await start();
    expect((await fetch(`${base}/readyz`)).status).toBe(200);
  });
});

describe("config helpers", () => {
  it("reads env with fallbacks", () => {
    process.env.BF_STR = "x";
    process.env.BF_INT = "42";
    process.env.BF_BAD = "nope";
    expect(envString("BF_STR", "d")).toBe("x");
    expect(envString("BF_MISSING", "d")).toBe("d");
    expect(envInt("BF_INT", 1)).toBe(42);
    expect(envInt("BF_BAD", 1)).toBe(1);
    expect(requireEnv("BF_STR")).toBe("x");
    expect(() => requireEnv("BF_MISSING")).toThrow(/BF_MISSING/);
  });
});

describe("correlationMiddleware", () => {
  const app = () => {
    const koa = new Koa();
    koa.use(correlationMiddleware());
    koa.use((ctx) => {
      ctx.body = { id: ctx.state.correlationId };
    });
    return koa.callback();
  };

  it("keeps a safe incoming id", async () => {
    const res = await request(app()).get("/").set("X-Correlation-Id", "web-1.a_b");
    expect(res.headers["x-correlation-id"]).toBe("web-1.a_b");
    expect(res.body.id).toBe("web-1.a_b");
  });

  it.each(["has space", "x".repeat(101), ""])("replaces %j with a UUID", async (header) => {
    const res = await request(app()).get("/").set("X-Correlation-Id", header);
    expect(res.headers["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
});
