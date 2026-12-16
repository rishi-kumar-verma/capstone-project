import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { callThrift, createServiceApp, type Logger } from "@brokerflow/observability";
import { ComplianceFiles } from "./compliance-files.js";
import { documentHandlers } from "./documents-handler.js";
import { facts, fakes, pdfBytes, TRANSACTION } from "./test-files.js";

const { ChecklistItemType, FileState, ItemStatus, ReviewDecision, SignerRole } = compliance;
type Client = InstanceType<typeof ComplianceService.Client>;
type ComplianceFile = InstanceType<typeof compliance.ComplianceFile>;

const rc = new common.RequestContext({ requestId: "r-1", userId: "u-coordinator", role: "coordinator" });
const error = jest.fn();
let fake: ReturnType<typeof fakes>;
let server: Server;
let url: string;

beforeEach(async () => {
  error.mockClear();
  fake = fakes();
  const handler = documentHandlers(new ComplianceFiles(fake.deps), { error, warn: jest.fn() } as unknown as Logger);
  server = createServiceApp({ processor: new ComplianceService.Processor(handler) }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift`;
});
afterEach(() => {
  server.close();
});

const call = <T>(run: (c: Client) => Promise<T>) => callThrift(ComplianceService, url, run);
const failure = (run: (c: Client) => Promise<unknown>) => call(run).then(() => undefined, (err: unknown) => err);
const upload = (item: number, content = pdfBytes(`item ${item}`)) =>
  call((c) => c.uploadDocument(rc, new compliance.UploadDocumentRequest({ transactionId: TRANSACTION, item, fileName: "a.pdf", content })));
const review = (documentId: string, decision: number, reason?: string) =>
  new compliance.ReviewDocumentRequest({ transactionId: TRANSACTION, documentId, decision, reason });
const item = (file: ComplianceFile, type: number) => file.items.find((i) => i.type === type)!;

describe("the file over Thrift", () => {
  it("always has the six items; the checklist's fields are absent until it is generated", async () => {
    const file = await call((c) => c.getComplianceFile(rc, TRANSACTION));
    expect(file.transactionId).toBe(TRANSACTION);
    expect(file.items.map((i) => i.type)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(file.items.map((i) => i.status)).toEqual(Array(6).fill(ItemStatus.MISSING));
    expect(item(file, ChecklistItemType.SELLER_DISCLOSURE).signedBy).toEqual([SignerRole.SELLER, SignerRole.BUYER]);
    expect(file.state ?? undefined).toBeUndefined();
    expect(file.generatedBy ?? undefined).toBeUndefined();
  });

  it("goes from upload to approval", async () => {
    let file = await call((c) => c.generateChecklist(rc, TRANSACTION));
    expect(file).toMatchObject({ state: FileState.WAITING, generatedBy: "u-coordinator" });
    for (const { type, signedBy } of file.items) {
      file = await upload(type);
      const { id } = item(file, type).versions[0]!;
      if (signedBy.length > 0) {
        expect(item(file, type).status).toBe(ItemStatus.AWAITING_SIGNATURES);
        file = await call((c) => c.sendForSignature(rc, TRANSACTION, id));
        for (const signer of item(file, type).versions[0]!.signers) file = await call((c) => c.recordSignature(rc, TRANSACTION, signer.id));
        expect(item(file, type).versions[0]!.signers[0]).toMatchObject({ recordedBy: "u-coordinator", signedAt: expect.any(String) });
      }
      expect(item(file, type).status).toBe(ItemStatus.READY_FOR_REVIEW);
      expect(file.state).toBe(FileState.NEEDS_REVIEW);
      file = await call((c) => c.reviewDocument(rc, review(id, ReviewDecision.ACCEPTED)));
      expect(item(file, type).versions[0]!.review).toMatchObject({ decision: ReviewDecision.ACCEPTED, reviewerId: "u-coordinator" });
    }
    expect(file.state).toBe(FileState.READY_TO_APPROVE);
    file = await call((c) => c.approveFile(rc, TRANSACTION));
    expect(file).toMatchObject({ state: FileState.APPROVED, approvedBy: "u-coordinator", approvedAt: expect.any(String) });
  });

  it("answers a document's bytes, and a rejection's reason", async () => {
    await call((c) => c.generateChecklist(rc, TRANSACTION));
    const { id } = item(await upload(ChecklistItemType.LOAN_APPROVAL), ChecklistItemType.LOAN_APPROVAL).versions[0]!;
    const document = await call((c) => c.getDocumentContent(rc, TRANSACTION, id));
    expect(document).toMatchObject({ fileName: "a.pdf", contentType: "application/pdf" });
    expect(document.content.equals(pdfBytes("item 5"))).toBe(true);

    const rejected = await call((c) => c.reviewDocument(rc, review(id, ReviewDecision.REJECTED, "Blurred")));
    expect(item(rejected, ChecklistItemType.LOAN_APPROVAL)).toMatchObject({ status: ItemStatus.REJECTED, versions: [{ review: { reason: "Blurred" } }] });
  });
});

describe("what it answers when it can't", () => {
  it("a broken rule is a Conflict", async () => {
    expect(await failure((c) => c.approveFile(rc, TRANSACTION))).toMatchObject({ name: "Conflict", message: "Generate the checklist first." });
  });

  it("an unknown document or a malformed id is NotFound", async () => {
    for (const id of ["22222222-2222-4222-8222-222222222222", "nope"]) {
      expect(await failure((c) => c.getDocumentContent(rc, TRANSACTION, id))).toBeInstanceOf(common.NotFound);
    }
    expect(await failure((c) => c.getComplianceFile(rc, ""))).toBeInstanceOf(common.NotFound);
  });

  it("bad input is a ValidationError that names the field", async () => {
    const fieldsOf = async (run: (c: Client) => Promise<unknown>) => ((await failure(run)) as InstanceType<typeof common.ValidationError>).fields.map((f) => f.field);
    expect(await failure(() => upload(ChecklistItemType.LOAN_APPROVAL, Buffer.from("hello")))).toMatchObject({ message: "Upload a PDF, PNG or JPEG file." });
    expect(await fieldsOf(() => upload(ChecklistItemType.LOAN_APPROVAL, Buffer.alloc(0)))).toEqual(["content"]);
    expect(await fieldsOf(() => upload(99))).toEqual(["item"]);
    expect(await fieldsOf((c) => c.reviewDocument(rc, review("22222222-2222-4222-8222-222222222222", 9)))).toEqual(["decision"]);
    expect(await fieldsOf((c) => c.reviewDocument(rc, review("22222222-2222-4222-8222-222222222222", ReviewDecision.REJECTED)))).toEqual(["reason"]);
  });

  it("a missing dependency is Unavailable", async () => {
    fake.deps.readTransaction = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    expect(await failure((c) => c.generateChecklist(rc, TRANSACTION))).toMatchObject({ dependency: "transaction-go" });
  });

  it("anything else is logged, and answered without its cause", async () => {
    fake.deps.readTransaction = async () => facts();
    fake.deps.store = { ...fake.deps.store, load: async () => { throw new Error("password authentication failed"); } };
    const err = await failure((c) => c.getComplianceFile(rc, TRANSACTION));
    expect(err).toMatchObject({ message: "internal error" });
    expect(err).not.toBeInstanceOf(common.NotFound);
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe("the reviewer's list", () => {
  const page = (n: number, pageSize: number) => new common.PageRequest({ page: n, pageSize });

  it("filters, pages and counts the items", async () => {
    const list = jest.fn(fake.deps.store.list);
    list.mockResolvedValue({
      items: [{ transactionId: TRANSACTION, address: "12 Harbour St", closingDate: "2027-02-15", state: "needs_review", readyItems: 2, acceptedItems: 3 }],
      total: 21,
    });
    fake.deps.store = { ...fake.deps.store, list };
    const answer = await call((c) => c.listFiles(rc, new compliance.FileFilter({ state: FileState.NEEDS_REVIEW }), page(2, 20)));
    expect(list).toHaveBeenCalledWith("needs_review", 2, 20);
    expect(answer.page).toMatchObject({ page: 2, pageSize: 20, total: 21 });
    expect(answer.items).toEqual([
      expect.objectContaining({ transactionId: TRANSACTION, closingDate: "2027-02-15", state: FileState.NEEDS_REVIEW, readyItems: 2, acceptedItems: 3, totalItems: 6 }),
    ]);

    await call((c) => c.listFiles(rc, new compliance.FileFilter(), page(1, 20)));
    expect(list).toHaveBeenLastCalledWith(undefined, 1, 20);
  });

  it("refuses an unknown state or page", async () => {
    expect(await failure((c) => c.listFiles(rc, new compliance.FileFilter({ state: 9 as number }), page(1, 20)))).toBeInstanceOf(common.ValidationError);
    expect(await failure((c) => c.listFiles(rc, new compliance.FileFilter(), page(0, 101)))).toMatchObject({
      fields: [{ field: "page.page" }, { field: "page.pageSize" }],
    });
  });
});
