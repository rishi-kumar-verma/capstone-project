import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { compliance } from "@brokerflow/contracts";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";
import { AuditStore } from "./audit-store.js";
import { decideApproval, decideGenerate, decideReview, decideSend, decideSignature, decideUpload, Refused, type Change } from "./domain/changes.js";
import { ITEMS, type ComplianceFile, type ItemKey } from "./domain/checklist.js";
import { FileStore, type Actor } from "./file-store.js";
import { facts, latest, newDocument, stamp } from "./test-files.js";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const casey: Actor = { id: "u-coordinator", role: "coordinator", requestId: "r-1", correlationId: "c-1", traceId: "0af7651916cd43dd8448eb211c80319c" };
const morgan: Actor = { id: "u-compliance", role: "compliance" };

/** The same versions in the same order, whichever way the file was built. */
const sorted = (file: ComplianceFile): ComplianceFile => ({
  ...file,
  versions: [...file.versions].sort((a, b) => a.item.localeCompare(b.item) || a.version - b.version),
});

(containersDisabled ? describe.skip : describe)("FileStore on Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let store: FileStore;

  beforeAll(async () => {
    postgres = await startPostgres();
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query("CREATE SCHEMA compliance");
    await admin.end();
    await migrate(postgres.url, MIGRATIONS, "compliance");
    pool = new pg.Pool({ connectionString: postgres.url, options: "-c search_path=compliance" });
    store = new FileStore(pool);
  });
  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  /** Runs a change and checks that what it answers is what the tables now hold. */
  async function change(transactionId: string, actor: Actor, decide: (file: ComplianceFile, at: string) => Change | undefined) {
    const result = await store.change(transactionId, actor, decide);
    expect(sorted(await store.load(transactionId))).toEqual(sorted(result.file));
    return result;
  }
  const upload = (t: string, item: ItemKey, over: Parameters<typeof newDocument>[1] = {}) =>
    change(t, casey, (file, at) => decideUpload(file, facts(), stamp(casey.id, at), newDocument(item, over)));
  const generate = (t: string, closingDate = "2027-02-15") =>
    change(t, casey, (file, at) => decideGenerate(file, facts({ closingDate }), stamp(casey.id, at)));

  const activity = async (t: string) =>
    (await new AuditStore(pool).list(new compliance.AuditFilter({ resourceType: "transaction", resourceId: t }), 1, 100)).items.reverse();

  it("answers an empty file for a transaction it has never seen", async () => {
    const t = randomUUID();
    expect(await store.load(t)).toEqual({ transactionId: t, versions: [], checklist: undefined });
  });

  it("keeps a file from its first upload to its approval, with an audit event for each change", async () => {
    const t = randomUUID();
    await upload(t, "purchase_agreement", { fileName: "agreement.pdf", contentType: "image/png", sizeBytes: 1234, sha256: "abc" });
    await generate(t);
    for (const item of ITEMS) {
      const file = item.key === "purchase_agreement" ? await store.load(t) : (await upload(t, item.key)).file;
      const { id } = latest(file, item.key);
      if (item.signedBy.length > 0) {
        const sent = await change(t, casey, (f, at) => decideSend(f, facts(), stamp(casey.id, at), id));
        for (const signer of latest(sent.file, item.key).signers) {
          await change(t, casey, (f, at) => decideSignature(f, facts(), stamp(casey.id, at), signer.id));
        }
      }
      await change(t, morgan, (f, at) => decideReview(f, facts(), stamp(morgan.id, at), id, { decision: "accepted" }));
    }
    const approved = await change(t, morgan, (f, at) => decideApproval(f, facts(), stamp(morgan.id, at)));

    expect(approved.file.checklist).toMatchObject({ generatedBy: "u-coordinator", approvedBy: "u-compliance" });
    expect(latest(approved.file, "purchase_agreement")).toMatchObject({
      fileName: "agreement.pdf",
      contentType: "image/png",
      sizeBytes: 1234,
      sha256: "abc",
      signers: [{ name: "Alex Buyer", recordedBy: "u-coordinator" }, { name: "Blake Buyer" }, { name: "Sam Seller" }],
      review: { decision: "accepted", reviewerId: "u-compliance" },
    });
    expect(await store.list("approved", 1, 100)).toMatchObject({
      items: expect.arrayContaining([
        { transactionId: t, address: "12 Harbour St", closingDate: "2027-02-15", state: "approved", readyItems: 0, acceptedItems: 6 },
      ]),
    });

    const events = await activity(t);
    const count = (action: string) => events.filter((e) => e.action === action).length;
    expect(["document.upload", "checklist.generate", "signature.request", "signature.record", "document.accept", "checklist.approve"].map(count)).toEqual([6, 1, 3, 8, 6, 1]);
    expect(events[0]).toMatchObject({
      source: "compliance-node",
      actorId: "u-coordinator",
      role: "coordinator",
      action: "document.upload",
      outcome: compliance.AuditOutcome.SUCCESS,
      details: { item: "Purchase agreement", version: "1", sha256: "abc" },
      requestId: "r-1",
      correlationId: "c-1",
      traceId: "0af7651916cd43dd8448eb211c80319c",
    });
  });

  it("keeps every decision, and answers the latest", async () => {
    const t = randomUUID();
    await generate(t);
    const { id } = latest((await upload(t, "loan_approval")).file, "loan_approval");
    const review = (verdict: Parameters<typeof decideReview>[4]) =>
      change(t, morgan, (f, at) => decideReview(f, facts(), stamp(morgan.id, at), id, verdict));
    await review({ decision: "accepted" });
    const rejected = await review({ decision: "rejected", reason: "Wrong lender" });
    expect(latest(rejected.file, "loan_approval").review).toMatchObject({ decision: "rejected", reason: "Wrong lender" });
    const { rows } = await pool.query("SELECT decision FROM reviews WHERE document_id = $1 ORDER BY seq", [id]);
    expect(rows).toEqual([{ decision: "accepted" }, { decision: "rejected" }]);
  });

  it("answers the last decision recorded, whatever the clock says", async () => {
    const t = randomUUID();
    await generate(t);
    const { id } = latest((await upload(t, "loan_approval")).file, "loan_approval");
    const decide = (at: string, verdict: Parameters<typeof decideReview>[4]) =>
      change(t, morgan, (f) => decideReview(f, facts(), stamp(morgan.id, at), id, verdict));
    const verdicts = [
      ["2027-01-10T10:00:00.000Z", { decision: "accepted" }],
      ["2027-01-10T10:00:00.000Z", { decision: "rejected", reason: "Blurred" }], // the same instant
      ["2027-01-10T09:00:00.000Z", { decision: "accepted" }], // the clock stepped back
    ] as const;
    for (const [at, verdict] of verdicts) {
      await decide(at, verdict);
      expect(latest(await store.load(t), "loan_approval").review).toMatchObject({ decision: verdict.decision, decidedAt: at });
    }
  });

  it("a repeat changes nothing and records nothing", async () => {
    const t = randomUUID();
    await upload(t, "loan_approval", { sha256: "same" });
    const again = await upload(t, "loan_approval", { sha256: "same" });
    expect(again.changed).toBe(false);
    expect(again.file.versions).toHaveLength(1);
    expect(await activity(t)).toHaveLength(1);
  });

  it("a refusal changes nothing", async () => {
    const t = randomUUID();
    await upload(t, "loan_approval");
    await expect(store.change(t, casey, (f, at) => decideUpload(f, facts({ active: false }), stamp(casey.id, at), newDocument("loan_approval")))).rejects.toThrow(Refused);
    expect((await store.load(t)).versions).toHaveLength(1);
  });

  it("saves nothing when the audit event can't be saved", async () => {
    const t = randomUUID();
    const unstorable: Actor = { id: "u-\u0000" }; // Postgres text can't hold a NUL
    await expect(store.change(t, unstorable, (f, at) => decideUpload(f, facts(), stamp(casey.id, at), newDocument("loan_approval")))).rejects.toThrow(
      /invalid byte sequence/,
    );
    expect((await store.load(t)).versions).toEqual([]);
  });

  it("runs changes to one file one after the other", async () => {
    const t = randomUUID();
    await Promise.all(
      Array.from({ length: 5 }, () =>
        store.change(t, casey, (file, at) => decideUpload(file, facts(), stamp(casey.id, at), newDocument("loan_approval"))),
      ),
    );
    const versions = (await store.load(t)).versions.map((v) => v.version);
    expect(versions.sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("finds a document only under its own transaction", async () => {
    const t = randomUUID();
    const { id, objectKey } = latest((await upload(t, "loan_approval")).file, "loan_approval");
    expect(await store.document(t, id)).toEqual({ fileName: "loan_approval.pdf", contentType: "application/pdf", objectKey });
    expect(await store.document(randomUUID(), id)).toBeUndefined();
    expect(await store.document(t, randomUUID())).toBeUndefined();
  });

  it("lists generated files by closing date, a page at a time, by state", async () => {
    await pool.query("DELETE FROM checklists");
    const [late, soon, ready] = [randomUUID(), randomUUID(), randomUUID()];
    await generate(late, "2027-03-01");
    await generate(soon, "2027-01-20");
    await generate(ready, "2027-02-01");
    await upload(ready, "loan_approval");
    await upload(randomUUID(), "loan_approval"); // not generated: not listed

    const ids = async (...args: Parameters<FileStore["list"]>) => (await store.list(...args)).items.map((f) => f.transactionId);
    expect(await ids(undefined, 1, 20)).toEqual([soon, ready, late]);
    expect(await ids("waiting", 1, 20)).toEqual([soon, late]);
    expect(await ids("approved", 1, 20)).toEqual([]);
    expect(await store.list(undefined, 2, 2)).toMatchObject({ total: 3, items: [{ transactionId: late }] });
    expect(await store.list("needs_review", 1, 20)).toEqual({
      total: 1,
      items: [{ transactionId: ready, address: "12 Harbour St", closingDate: "2027-02-01", state: "needs_review", readyItems: 1, acceptedItems: 0 }],
    });
  });
});
