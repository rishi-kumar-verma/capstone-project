import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, expect, it, jest } from "@jest/globals";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { callThrift, createServiceApp, type ReadyChecks } from "@brokerflow/observability";
import type { AuditEvent } from "./audit.js";
import { ComplianceFiles } from "./compliance-files.js";
import { documentHandlers } from "./documents-handler.js";
import { createHandler, SERVICE_NAME, type AuditRepository } from "./service.js";
import { fakes, TRANSACTION } from "./test-files.js";

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

type Client = InstanceType<typeof ComplianceService.Client>;

function fakeAudit() {
  const stored: AuditEvent[] = [];
  return {
    stored,
    record: jest.fn<AuditRepository["record"]>(async (events) => void stored.push(...events)),
    list: jest.fn<AuditRepository["list"]>(async () => ({ items: stored.slice(0, 1), total: stored.length })),
  };
}

async function call<T>(run: (c: Client) => Promise<T>, audit: AuditRepository = fakeAudit(), checks?: ReadyChecks): Promise<T> {
  const documents = documentHandlers(new ComplianceFiles(fakes().deps));
  const app = createServiceApp({ processor: new ComplianceService.Processor(createHandler("test", checks, audit, documents)) });
  server = app.listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/thrift`;
  return callThrift(ComplianceService, url, run);
}

const rc = new common.RequestContext({ requestId: "r-1", userId: "gateway", role: "service" });
const event = (over: Record<string, unknown> = {}) =>
  new compliance.AuditEvent({
    eventId: "0b7e6c1a-7a5c-4f43-9c11-1d4a5f0e8a21",
    occurredAt: "2027-01-05T10:00:00.000Z",
    source: "gateway",
    actorId: "u-finance",
    action: "auth.login",
    resourceType: "session",
    outcome: compliance.AuditOutcome.SUCCESS,
    ...over,
  });

it("answers health over Thrift as compliance-node", async () => {
  const status = await call((c) => c.health());
  expect(SERVICE_NAME).toBe("compliance-node");
  expect(status.service).toBe("compliance-node");
  expect(status.state).toBe(common.HealthState.OK);
});

it("reports the database and the documents store separately", async () => {
  const status = await call((c) => c.health(), fakeAudit(), {
    database: async () => {},
    documents: async () => {
      throw new Error('bucket "brokerflow-documents" does not exist');
    },
  });
  expect(status.state).toBe(common.HealthState.DOWN);
  expect(status.checks).toEqual({ database: "ok", documents: 'bucket "brokerflow-documents" does not exist' });
});

it("stores a valid batch", async () => {
  const audit = fakeAudit();
  await call((c) => c.recordAuditEvents(rc, [event()]), audit);
  expect(audit.record).toHaveBeenCalledTimes(1);
  expect(audit.stored).toEqual([expect.objectContaining({ actorId: "u-finance", action: "auth.login" })]);
});

it("accepts an empty batch without touching the store", async () => {
  const audit = fakeAudit();
  await call((c) => c.recordAuditEvents(rc, []), audit);
  expect(audit.record).not.toHaveBeenCalled();
});

it("rejects a batch with an invalid event, naming it, and stores nothing", async () => {
  const audit = fakeAudit();
  const err = await call((c) => c.recordAuditEvents(rc, [event(), event({ action: "Bad Action" })]), audit).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(common.ValidationError);
  expect((err as InstanceType<typeof common.ValidationError>).fields.map((f) => f.field)).toEqual(["events[1].action"]);
  expect(audit.record).not.toHaveBeenCalled();
});

it("lists with the filter and page it was given", async () => {
  const audit = fakeAudit();
  audit.stored.push(event());
  const filter = new compliance.AuditFilter({ resourceType: "transaction", resourceId: "t-1" });
  const page = await call((c) => c.listAuditEvents(rc, filter, new common.PageRequest({ page: 2, pageSize: 5 })), audit);
  expect(audit.list).toHaveBeenCalledWith(expect.objectContaining({ resourceType: "transaction", resourceId: "t-1" }), 2, 5);
  expect(page.page).toMatchObject({ page: 2, pageSize: 5, total: 1 });
  expect(page.items).toHaveLength(1);
});

it("rejects a page size over 100", async () => {
  const err = await call((c) => c.listAuditEvents(rc, new compliance.AuditFilter(), new common.PageRequest({ page: 1, pageSize: 101 }))).catch(
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(common.ValidationError);
});

it("answers the document operations beside the audit trail's", async () => {
  expect((await call((c) => c.getComplianceFile(rc, TRANSACTION))).items).toHaveLength(6);
});
