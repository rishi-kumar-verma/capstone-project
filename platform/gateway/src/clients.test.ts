import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, test } from "@jest/globals";
import { common, compliance, ComplianceService, partner, PartnerService, transaction, TransactionService } from "@brokerflow/contracts";
import { createServiceApp, ThriftCallError } from "@brokerflow/observability";
import { createThriftClients } from "./clients.js";
import { config, PDF, sampleComplianceFile, samplePartnerTask } from "./test-helpers.js";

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

test("partner tasks and closing readiness reach their services", async () => {
  const listen = async (processor: object) => {
    const s = createServiceApp({ processor: processor as never }).listen(0);
    await new Promise((resolve) => s.once("listening", resolve));
    return s;
  };
  const urlOf = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}/thrift`;
  // Each handler names every argument: the processor tells a promise from a callback by how many there are.
  const partnerServer = await listen(
    new PartnerService.Processor({
      listTasks: async (_rc: unknown, transactionId: string) => [samplePartnerTask({ transactionId })],
      assignTask: async (_rc: unknown, req: InstanceType<typeof partner.AssignTaskRequest>) => samplePartnerTask({ title: req.title }),
      updateTask: async (_rc: unknown, req: InstanceType<typeof partner.UpdateTaskRequest>) => samplePartnerTask({ status: req.status }),
      listOpenTasks: async (_rc: unknown, _filter: unknown, _page: unknown) => new partner.TaskPage({ items: [samplePartnerTask()], page: new common.PageInfo({ page: 1, pageSize: 20, total: 1 }) }),
    } as never),
  );
  const transactionServer = await listen(
    new TransactionService.Processor({
      getClosingReadiness: async (_rc: unknown, _transactionId: string) =>
        new transaction.ClosingReadiness({ ready: true, openMilestones: [], documentsApproved: true, openTasks: [], totalTasks: 1 }),
    } as never),
  );
  try {
    const clients = createThriftClients({
      ...config,
      serviceUrls: { ...config.serviceUrls, "partner-python": urlOf(partnerServer), "transaction-go": urlOf(transactionServer) },
    });
    const rc = new common.RequestContext({ requestId: "r-1", userId: "u-1", role: "coordinator", correlationId: "c-1" });

    expect((await clients.partner.listTasks(rc, "t-1"))[0]!.transactionId).toBe("t-1");
    const assign = new partner.AssignTaskRequest({ transactionId: "t-1", partnerType: partner.PartnerType.TITLE, title: "Search", company: "Lone Star", slaHours: 24 });
    expect((await clients.partner.assignTask(rc, assign)).title).toBe("Search");
    const update = new partner.UpdateTaskRequest({ transactionId: "t-1", taskId: "p-1", status: partner.TaskStatus.DONE });
    expect((await clients.partner.updateTask(rc, update)).status).toBe(partner.TaskStatus.DONE);
    const page = await clients.partner.listOpenTasks(rc, new partner.TaskFilter(), new common.PageRequest({ page: 1, pageSize: 20 }));
    expect(page.page.total).toBe(1);
    expect((await clients.transaction.getClosingReadiness(rc, "t-1")).ready).toBe(true);
  } finally {
    for (const s of [partnerServer, transactionServer]) {
      s.closeAllConnections();
      s.close();
    }
  }
});
