import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, it } from "@jest/globals";
import { common, ComplianceService } from "@brokerflow/contracts";
import { callThrift, createServiceApp, type ReadyChecks } from "@brokerflow/observability";
import { createHandler, SERVICE_NAME } from "./service.js";

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

type Client = InstanceType<typeof ComplianceService.Client>;

async function healthOf(checks?: ReadyChecks) {
  const app = createServiceApp({ processor: new ComplianceService.Processor(createHandler("test", checks)) });
  server = app.listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/thrift`;
  return callThrift(ComplianceService, url, (c: Client) => c.health());
}

it("answers health over Thrift as compliance-node", async () => {
  const status = await healthOf();
  expect(SERVICE_NAME).toBe("compliance-node");
  expect(status.service).toBe("compliance-node");
  expect(status.state).toBe(common.HealthState.OK);
});

it("reports the database and the documents store separately", async () => {
  const status = await healthOf({
    database: async () => {},
    documents: async () => {
      throw new Error('bucket "brokerflow-documents" does not exist');
    },
  });
  expect(status.state).toBe(common.HealthState.DOWN);
  expect(status.checks).toEqual({ database: "ok", documents: 'bucket "brokerflow-documents" does not exist' });
});
