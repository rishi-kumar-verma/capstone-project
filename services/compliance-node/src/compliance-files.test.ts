import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, jest } from "@jest/globals";
import { common } from "@brokerflow/contracts";
import { ThriftCallError, type Logger } from "@brokerflow/observability";
import { ComplianceFiles } from "./compliance-files.js";
import { NotInFile, Refused } from "./domain/changes.js";
import { Invalid } from "./domain/input.js";
import { acceptedFile, emptyFile, facts, fakes, generate, latest, pdfBytes, TRANSACTION, upload as uploaded } from "./test-files.js";
import type { ReadTransaction } from "./transactions.js";

const rc = new common.RequestContext({ requestId: "r-1", userId: "u-coordinator", role: "coordinator", correlationId: "c-1" });
const content = pdfBytes();
const request = (over = {}) => ({ transactionId: TRANSACTION, item: "loan_approval" as const, fileName: "loan.pdf", content, ...over });
const down = async () => {
  throw new Error("connect ECONNREFUSED");
};
const fakeLogger = () => ({ warn: jest.fn(), error: jest.fn() }) as unknown as Logger & { warn: jest.Mock };

describe("uploading", () => {
  it("stores the object, then its row, and says who asked", async () => {
    const { deps, objects, actors } = fakes();
    const file = await new ComplianceFiles(deps).upload(rc, request({ fileName: "C:\\deals\\loan.pdf" }));
    const document = latest(file, "loan_approval");
    expect(document).toMatchObject({
      version: 1,
      fileName: "loan.pdf",
      contentType: "application/pdf",
      sizeBytes: content.length,
      sha256: createHash("sha256").update(content).digest("hex"),
      objectKey: `transactions/${TRANSACTION}/${document.id}`,
      uploadedBy: "u-coordinator",
    });
    expect(objects.get(document.objectKey)).toBe(content);
    expect(actors).toEqual([expect.objectContaining({ id: "u-coordinator", role: "coordinator", requestId: "r-1", correlationId: "c-1" })]);
  });

  it("checks the file before it calls anybody", async () => {
    const readTransaction = jest.fn(async () => facts());
    const { deps, objects } = fakes({ readTransaction });
    await expect(new ComplianceFiles(deps).upload(rc, request({ content: Buffer.from("hello") }))).rejects.toBeInstanceOf(Invalid);
    expect(readTransaction).not.toHaveBeenCalled();
    expect(objects.size).toBe(0);
  });

  it("saves nothing when the transaction can't be read", async () => {
    const logger = fakeLogger();
    const unreachable = fakes({ logger, readTransaction: async () => { throw new ThriftCallError("timeout", "did not answer"); } });
    await expect(new ComplianceFiles(unreachable.deps).upload(rc, request())).rejects.toMatchObject({ dependency: "transaction-go" });
    expect(unreachable.objects.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ dependency: "transaction-go" }), expect.any(String));

    const outside = fakes({ readTransaction: async () => { throw new common.NotFound({ message: "transaction t-1 not found" }); } });
    await expect(new ComplianceFiles(outside.deps).upload(rc, request())).rejects.toBeInstanceOf(common.NotFound);
  });

  it("saves nothing when the object can't be stored", async () => {
    const { deps, files } = fakes();
    deps.storage = { ...deps.storage, put: down };
    await expect(new ComplianceFiles(deps).upload(rc, request())).rejects.toMatchObject({ dependency: "document storage" });
    expect(files.size).toBe(0);
  });

  it("removes the object when the rules refuse the upload or it repeats the latest version", async () => {
    const closed = fakes({ readTransaction: async () => facts({ active: false }) });
    await expect(new ComplianceFiles(closed.deps).upload(rc, request())).rejects.toBeInstanceOf(Refused);
    expect(closed.objects.size).toBe(0);

    const { deps, objects } = fakes();
    const service = new ComplianceFiles(deps);
    await service.upload(rc, request());
    const again = await service.upload(rc, request({ fileName: "renamed.pdf" }));
    expect(again.versions).toHaveLength(1);
    expect(objects.size).toBe(1);
  });

  it("removes the object when saving the row fails", async () => {
    const { deps, objects } = fakes();
    deps.store = { ...deps.store, change: down };
    await expect(new ComplianceFiles(deps).upload(rc, request())).rejects.toThrow("ECONNREFUSED");
    expect(objects.size).toBe(0);
  });

  it("keeps the object when the row was saved after all, or nobody can tell", async () => {
    const committed = fakes();
    const { change } = committed.deps.store;
    committed.deps.store = {
      ...committed.deps.store,
      change: async (...args) => {
        await change(...args);
        throw new Error("connection lost during COMMIT");
      },
    };
    await expect(new ComplianceFiles(committed.deps).upload(rc, request())).rejects.toThrow("COMMIT");
    expect(committed.objects.size).toBe(1);

    const logger = fakeLogger();
    const gone = fakes({ logger });
    gone.deps.store = { ...gone.deps.store, change: down, isSaved: down };
    await expect(new ComplianceFiles(gone.deps).upload(rc, request())).rejects.toThrow("ECONNREFUSED");
    expect(gone.objects.size).toBe(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ object: expect.stringContaining(TRANSACTION) }), expect.any(String));
  });

  it("logs an object it can't remove, and still gives the real answer", async () => {
    const logger = fakeLogger();
    const { deps } = fakes({ logger, readTransaction: async () => facts({ active: false }) });
    deps.storage = { ...deps.storage, remove: down };
    await expect(new ComplianceFiles(deps).upload(rc, request())).rejects.toBeInstanceOf(Refused);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ object: expect.stringContaining(TRANSACTION) }), expect.any(String));
  });
});

describe("opening a document", () => {
  it("answers the bytes with the stored name and type", async () => {
    const { deps } = fakes();
    const service = new ComplianceFiles(deps);
    const { id } = latest(await service.upload(rc, request()), "loan_approval");
    expect(await service.content(TRANSACTION, id)).toEqual({ fileName: "loan.pdf", contentType: "application/pdf", content });
  });

  it("doesn't find another transaction's document, or an id that isn't one", async () => {
    const { deps } = fakes();
    const service = new ComplianceFiles(deps);
    const { id } = latest(await service.upload(rc, request()), "loan_approval");
    await expect(service.content(randomUUID(), id)).rejects.toBeInstanceOf(NotInFile);
    await expect(service.content(TRANSACTION, randomUUID())).rejects.toBeInstanceOf(NotInFile);
    await expect(service.content(TRANSACTION, "../secret")).rejects.toBeInstanceOf(NotInFile);
    await expect(service.load("t-1")).rejects.toBeInstanceOf(NotInFile);
  });

  it("names the storage when it can't be reached", async () => {
    const { deps } = fakes();
    const service = new ComplianceFiles(deps);
    const { id } = latest(await service.upload(rc, request()), "loan_approval");
    deps.storage = { ...deps.storage, get: down };
    await expect(service.content(TRANSACTION, id)).rejects.toMatchObject({ dependency: "document storage" });
  });
});

describe("the other changes", () => {
  it("run the rules with what transaction-go says now", async () => {
    const readTransaction = jest.fn<ReadTransaction>(async () => facts());
    const { deps, files } = fakes({ readTransaction });
    const service = new ComplianceFiles(deps);
    files.set(TRANSACTION, uploaded(generate(emptyFile()), "closing_disclosure"));
    const { id } = latest(await service.load(TRANSACTION), "closing_disclosure");

    const sent = await service.send(rc, TRANSACTION, id);
    for (const signer of latest(sent, "closing_disclosure").signers) await service.sign(rc, TRANSACTION, signer.id);
    const accepted = await service.review(rc, TRANSACTION, id, { decision: "accepted" });
    expect(latest(accepted, "closing_disclosure").review).toMatchObject({ decision: "accepted", reviewerId: "u-coordinator" });
    expect(readTransaction).toHaveBeenCalledTimes(4); // send, two signatures, review
    expect(readTransaction).toHaveBeenCalledWith(rc, TRANSACTION);
  });

  it("generate and approve", async () => {
    const { deps, files } = fakes();
    const service = new ComplianceFiles(deps);
    expect((await service.generate(rc, TRANSACTION)).checklist).toMatchObject({ generatedBy: "u-coordinator" });
    files.set(TRANSACTION, acceptedFile());
    expect((await service.approve(rc, TRANSACTION)).checklist).toMatchObject({ approvedBy: "u-coordinator" });
  });

  it("need no document storage", async () => {
    const { deps, files } = fakes();
    deps.storage = { put: down, get: down, remove: down };
    files.set(TRANSACTION, uploaded(generate(emptyFile()), "loan_approval"));
    const { id } = latest(await deps.store.load(TRANSACTION), "loan_approval");
    await expect(new ComplianceFiles(deps).review(rc, TRANSACTION, id, { decision: "accepted" })).resolves.toBeDefined();
  });

  it("refuse a rejection without a reason before calling anybody, and ids that aren't ids", async () => {
    const readTransaction = jest.fn(async () => facts());
    const service = new ComplianceFiles(fakes({ readTransaction }).deps);
    await expect(service.review(rc, TRANSACTION, randomUUID(), { decision: "rejected" })).rejects.toBeInstanceOf(Invalid);
    await expect(service.generate(rc, "t-1")).rejects.toBeInstanceOf(NotInFile);
    await expect(service.send(rc, TRANSACTION, "nope")).rejects.toBeInstanceOf(NotInFile);
    await expect(service.sign(rc, TRANSACTION, "nope")).rejects.toBeInstanceOf(NotInFile);
    expect(readTransaction).not.toHaveBeenCalled();
  });

  it("treat an id the same in capitals: it is the same lock and the same Activity", async () => {
    const { deps, files } = fakes();
    await new ComplianceFiles(deps).generate(rc, "AAAAAAAA-1111-4111-8111-111111111111");
    expect([...files.keys()]).toEqual(["aaaaaaaa-1111-4111-8111-111111111111"]);
  });
});
