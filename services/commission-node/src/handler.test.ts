import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, it } from "@jest/globals";
import { CommissionService, common } from "@brokerflow/contracts";
import { callThrift, createServiceApp } from "@brokerflow/observability";
import { createHandler } from "./handler.js";

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

type Client = InstanceType<typeof CommissionService.Client>;

async function healthOf(ready?: () => Promise<void>) {
  const app = createServiceApp({ processor: new CommissionService.Processor(createHandler("test", ready)), ready });
  server = app.listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/thrift`;
  return callThrift(CommissionService, url, (c: Client) => c.health());
}

it("answers health over Thrift", async () => {
  const status = await healthOf();
  expect(status.service).toBe("commission-node");
  expect(status.state).toBe(common.HealthState.OK);
});

it("reports DOWN when the database is unreachable", async () => {
  const status = await healthOf(async () => {
    throw new Error("connection refused");
  });
  expect(status.state).toBe(common.HealthState.DOWN);
});
