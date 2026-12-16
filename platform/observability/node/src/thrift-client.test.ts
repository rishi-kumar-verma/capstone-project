import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "@jest/globals";
import { common, compliance, ComplianceService, thrift } from "@brokerflow/contracts";
import { callThrift, createServiceApp, dependencyError, ThriftCallError } from "./index.js";

describe("dependencyError", () => {
  it("passes a declared exception on as it is", () => {
    const notFound = new common.NotFound({ message: "transaction t-1 not found" });
    expect(dependencyError("transaction-go", notFound)).toBe(notFound);
  });

  it.each([
    ["a timeout", new ThriftCallError("timeout", "transaction-go:9101 did not answer within 2000 ms")],
    ["a refused connection", new ThriftCallError("transport", "connect ECONNREFUSED")],
    ["the other service's internal error", new thrift.Thrift.TApplicationException(0, "internal error")],
    ["anything else", "boom"],
  ])("turns %s into Unavailable, naming the dependency", (_name, err) => {
    const mapped = dependencyError("transaction-go", err);
    expect(mapped).toBeInstanceOf(common.Unavailable);
    expect(mapped).toMatchObject({ dependency: "transaction-go", message: "transaction-go did not answer" });
  });
});

describe("binary fields", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
  });

  it("carries a 10 MB file both ways unchanged", async () => {
    const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");
    const content = randomBytes(10 * 1024 * 1024);
    let received = "";
    const handler = {
      uploadDocument: async (_rc: unknown, req: InstanceType<typeof compliance.UploadDocumentRequest>) => {
        received = sha256(req.content);
        return new compliance.ComplianceFile({ transactionId: req.transactionId, items: [] });
      },
      getDocumentContent: async (_rc: unknown, _transactionId: string, _documentId: string) =>
        new compliance.DocumentContent({ fileName: "big.pdf", contentType: "application/pdf", content }),
    };
    server = createServiceApp({ processor: new ComplianceService.Processor(handler), maxBodyBytes: 11 * 1024 * 1024 }).listen(0);
    await new Promise((resolve) => server!.once("listening", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
    type Client = InstanceType<typeof ComplianceService.Client>;
    const rc = new common.RequestContext({ requestId: "r-1", userId: "u-1", role: "coordinator" });

    const req = new compliance.UploadDocumentRequest({
      transactionId: "t-1",
      item: compliance.ChecklistItemType.PURCHASE_AGREEMENT,
      fileName: "big.pdf",
      content,
    });
    await callThrift(ComplianceService, url, (c: Client) => c.uploadDocument(rc, req), { timeoutMs: 20_000 });
    expect(received).toBe(sha256(content));

    const answer = await callThrift(ComplianceService, url, (c: Client) => c.getDocumentContent(rc, "t-1", "d-1"), { timeoutMs: 20_000 });
    expect(answer.content.length).toBe(content.length);
    expect(sha256(answer.content)).toBe(sha256(content));
  });
});
