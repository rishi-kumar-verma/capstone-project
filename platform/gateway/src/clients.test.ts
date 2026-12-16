import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, test } from "@jest/globals";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { createServiceApp, ThriftCallError } from "@brokerflow/observability";
import { createThriftClients } from "./clients.js";
import { config, PDF, sampleComplianceFile } from "./test-helpers.js";

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

test("files get their own, longer time limit", async () => {
  const slow = <T>(answer: T) => new Promise<T>((resolve) => void setTimeout(() => resolve(answer), 300));
  const handler = {
    getComplianceFile: (_rc: unknown, _transactionId: string) => slow(sampleComplianceFile()),
    uploadDocument: (_rc: unknown, _req: unknown) => slow(sampleComplianceFile()),
    getDocumentContent: (_rc: unknown, _transactionId: string, _documentId: string) =>
      slow(new compliance.DocumentContent({ fileName: "a.pdf", contentType: "application/pdf", content: PDF })),
  };
  server = createServiceApp({ processor: new ComplianceService.Processor(handler) }).listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
  const clients = createThriftClients({ ...config, timeoutMs: 100, fileTimeoutMs: 5000, serviceUrls: { ...config.serviceUrls, "compliance-node": url } });
  const rc = new common.RequestContext({ requestId: "r-1", userId: "u-1", role: "coordinator", correlationId: "c-1" });

  await expect(clients.compliance.getComplianceFile(rc, "t-1")).rejects.toBeInstanceOf(ThriftCallError);
  expect((await clients.compliance.getDocumentContent(rc, "t-1", "d-1")).content.equals(PDF)).toBe(true);
  const req = new compliance.UploadDocumentRequest({ transactionId: "t-1", item: compliance.ChecklistItemType.LOAN_APPROVAL, fileName: "a.pdf", content: PDF });
  expect((await clients.compliance.uploadDocument(rc, req)).items).toHaveLength(6);
});
