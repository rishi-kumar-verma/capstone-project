import { beforeAll, describe, expect, it } from "@jest/globals";
import {
  MAX_DOCUMENT_BYTES,
  type AuditEntry,
  type ChecklistItemType,
  type ComplianceFile,
  type ComplianceFilePage,
  type ComplianceFileSummary,
} from "@brokerflow/api-contracts";
import { AGENT_PARTY, create, gateway, newTransaction, tokenFor, upload } from "./client.js";
import { STACK_URL } from "./env.js";
import { jpeg, pdf, png } from "./files.js";

/** A transaction with one buyer, one seller, and Riley as the buyer's agent. */
async function openTransaction(withAgent = true): Promise<string> {
  const base = newTransaction();
  const res = await create("coordinator", withAgent ? { ...base, parties: [...base.parties, AGENT_PARTY] } : base);
  expect(res.status).toBe(201);
  return (res.body as { id: string }).id;
}

const post = async (username: string, path: string, body: object = {}) => gateway<ComplianceFile>(path, { token: await tokenFor(username), body });
const get = async <T>(username: string, path: string) => gateway<T>(path, { token: await tokenFor(username) });
const item = (file: ComplianceFile, type: ChecklistItemType) => file.items.find((i) => i.type === type)!;
const latest = (file: ComplianceFile, type: ChecklistItemType) => item(file, type).versions[0]!;

/** The reviewer's row for a transaction, from whichever page it is on. */
async function inReviewList(id: string, state: string): Promise<ComplianceFileSummary | undefined> {
  for (let page = 1; ; page++) {
    const { body } = await get<ComplianceFilePage>("compliance", `/compliance/files?state=${state}&pageSize=100&page=${page}`);
    const found = body.items.find((f) => f.transactionId === id);
    if (found || page * 100 >= body.page.total) return found;
  }
}

describe("demo steps 10-13: upload, generate, sign, review, approve", () => {
  let id: string;
  let file: ComplianceFile;
  const review = async (type: ChecklistItemType, body: object) => {
    const res = await post("compliance", `/transactions/${id}/documents/${latest(file, type).id}/review`, body);
    if (res.status === 200) file = res.body;
    return res;
  };

  beforeAll(async () => {
    id = await openTransaction();
  });

  it("the agent and the coordinator upload the six documents, before and after the checklist", async () => {
    const before = await get<ComplianceFile>("finance", `/transactions/${id}/documents`);
    expect(before.status).toBe(200);
    expect(before.body.items.map((i) => i.status)).toEqual(Array(6).fill("missing"));
    expect(before.body).not.toHaveProperty("state");

    expect((await upload("agent", id, "purchase_agreement", pdf("Purchase agreement"))).status).toBe(200);
    expect((await upload("agent", id, "seller_disclosure", pdf("Seller's disclosure"))).status).toBe(200);
    expect((await post("coordinator", `/transactions/${id}/checklist`)).status).toBe(200);
    await upload("coordinator", id, "inspection_report", png(), { type: "image/png", name: "inspection.png" });
    await upload("coordinator", id, "appraisal_report", jpeg(), { type: "image/jpeg", name: "appraisal.jpg" });
    await upload("coordinator", id, "loan_approval", pdf("Loan approval"));
    const res = await upload("coordinator", id, "closing_disclosure", pdf("Closing disclosure"), { name: "Überweisung 🏠.pdf" });
    file = res.body;

    expect(latest(file, "purchase_agreement")).toMatchObject({ version: 1, uploadedBy: "u-agent", contentType: "application/pdf" });
    expect(latest(file, "inspection_report").contentType).toBe("image/png");
    expect(latest(file, "appraisal_report").contentType).toBe("image/jpeg");
    expect(latest(file, "closing_disclosure").fileName).toBe("Überweisung 🏠.pdf");
    expect(file.items.map((i) => i.status)).toEqual([
      "awaiting_signatures",
      "awaiting_signatures",
      "ready_for_review",
      "ready_for_review",
      "ready_for_review",
      "awaiting_signatures",
    ]);
  });

  it("the coordinator sends three items and records every signature", async () => {
    expect((await review("purchase_agreement", { decision: "accepted" })).body).toMatchObject({ error: { message: "Waiting for 2 more signatures." } });

    for (const type of ["purchase_agreement", "seller_disclosure", "closing_disclosure"] as const) {
      file = (await post("coordinator", `/transactions/${id}/documents/${latest(file, type).id}/signatures`)).body;
      for (const signer of latest(file, type).signers) {
        file = (await post("coordinator", `/transactions/${id}/signers/${signer.id}/sign`)).body;
      }
      expect(item(file, type).status).toBe("ready_for_review");
    }
    expect(latest(file, "purchase_agreement").signers.map((s) => [s.role, s.name])).toEqual([
      ["buyer", "Ivy Buyer"],
      ["seller", "Sid Seller"],
    ]);
    expect(latest(file, "closing_disclosure").signers.map((s) => s.name)).toEqual(["Ivy Buyer"]);
  });

  it("the reviewer finds the file, rejects one document, and accepts its corrected version and the rest", async () => {
    expect(await inReviewList(id, "needs_review")).toMatchObject({ readyItems: 6, acceptedItems: 0, totalItems: 6 });

    expect((await review("loan_approval", { decision: "rejected" })).status).toBe(400);
    expect((await review("loan_approval", { decision: "rejected", reason: "Wrong lender" })).status).toBe(200);
    expect(item(file, "loan_approval")).toMatchObject({ status: "rejected", versions: [{ review: { reason: "Wrong lender", reviewerId: "u-compliance" } }] });
    const same = await upload("coordinator", id, "loan_approval", pdf("Loan approval"));
    expect(same.status).toBe(409);
    expect(same.body).toMatchObject({ error: { message: "This is the file that was rejected. Upload a corrected one." } });

    const replaced = latest(file, "loan_approval").id;
    file = (await upload("coordinator", id, "loan_approval", pdf("Loan approval, corrected"))).body;
    expect(item(file, "loan_approval").versions.map((v) => v.version)).toEqual([2, 1]);
    const stale = await post("compliance", `/transactions/${id}/documents/${replaced}/review`, { decision: "accepted" });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ error: { message: "A newer version was uploaded. Review that one." } });

    for (const { type } of file.items) expect((await review(type, { decision: "accepted" })).status).toBe(200);
    expect(file.state).toBe("ready_to_approve");
  });

  it("approval is final: every change is refused, and the documents still open", async () => {
    const approved = await post("compliance", `/transactions/${id}/checklist/approve`);
    expect(approved.body).toMatchObject({ state: "approved", approvedBy: "u-compliance" });
    expect(await inReviewList(id, "approved")).toMatchObject({ acceptedItems: 6 });

    const refusals = [
      await upload("coordinator", id, "loan_approval", pdf("Too late")),
      await post("coordinator", `/transactions/${id}/documents/${latest(file, "purchase_agreement").id}/signatures`),
      await post("coordinator", `/transactions/${id}/signers/${latest(file, "purchase_agreement").signers[0]!.id}/sign`),
      await review("loan_approval", { decision: "rejected", reason: "Changed my mind" }),
    ];
    for (const res of refusals) {
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ error: { message: "This file is approved, so its documents can't change." } });
    }

    const { id: documentId } = latest(file, "closing_disclosure");
    const opened = await fetch(`${STACK_URL}/api/v3/transactions/${id}/documents/${documentId}/content`, {
      headers: { Authorization: `Bearer ${await tokenFor("admin")}` },
    });
    expect(opened.status).toBe(200);
    expect(Buffer.from(await opened.arrayBuffer()).equals(pdf("Closing disclosure"))).toBe(true);
    expect(opened.headers.get("content-type")).toBe("application/pdf");
    expect(opened.headers.get("content-disposition")).toMatch(/^inline; .*filename\*=UTF-8''%C3%9Cberweisung/);
    expect(opened.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("every step is in the transaction's Activity straight away", async () => {
    const { body } = await get<{ items: AuditEntry[] }>("coordinator", `/transactions/${id}/activity?pageSize=100`);
    const events = body.items.filter((e) => e.source === "compliance-node");
    const count = (action: string) => events.filter((e) => e.action === action).length;
    expect({
      uploads: count("document.upload"),
      generated: count("checklist.generate"),
      requests: count("signature.request"),
      signatures: count("signature.record"),
      accepted: count("document.accept"),
      rejected: count("document.reject"),
      approved: count("checklist.approve"),
    }).toEqual({ uploads: 7, generated: 1, requests: 3, signatures: 5, accepted: 6, rejected: 1, approved: 1 });
    expect(events.find((e) => e.action === "document.reject")!.details).toEqual({ item: "Loan approval", version: "1", reason: "Wrong lender" });
    // File names can hold personal details.
    expect(JSON.stringify(body.items)).not.toContain("Überweisung");
  });
});

describe("what an upload must be", () => {
  let id: string;
  beforeAll(async () => {
    id = await openTransaction();
  });

  it.each([
    ["a renamed text file", Buffer.from("hello"), "application/pdf", 400, "Upload a PDF, PNG or JPEG file."],
    ["an empty file", Buffer.alloc(0), "application/pdf", 400, "The file is empty."],
    ["another type", Buffer.from("hello"), "text/plain", 415, "Upload a PDF, PNG or JPEG file."],
    ["a file over 10 MB", Buffer.alloc(MAX_DOCUMENT_BYTES + 1), "application/pdf", 413, "The file is larger than 10 MB."],
  ])("refuses %s, and adds no version", async (_name, content, type, status, message) => {
    const res = await upload("coordinator", id, "loan_approval", content, { type });
    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ error: { message } });
    const file = await get<ComplianceFile>("coordinator", `/transactions/${id}/documents`);
    expect(item(file.body, "loan_approval").versions).toEqual([]);
  });

  it("takes exactly 10 MB, and the same file twice is one version", async () => {
    const content = Buffer.concat([pdf("Big"), Buffer.alloc(MAX_DOCUMENT_BYTES)]).subarray(0, MAX_DOCUMENT_BYTES);
    const first = await upload("coordinator", id, "loan_approval", content);
    expect(first.status).toBe(200);
    expect(latest(first.body, "loan_approval").sizeBytes).toBe(MAX_DOCUMENT_BYTES);
    // Read back through the gateway, byte for byte.
    const opened = await fetch(`${STACK_URL}/api/v3/transactions/${id}/documents/${latest(first.body, "loan_approval").id}/content`, {
      headers: { Authorization: `Bearer ${await tokenFor("coordinator")}` },
    });
    expect(opened.status).toBe(200);
    expect(Buffer.from(await opened.arrayBuffer()).equals(content)).toBe(true);
    const again = await upload("coordinator", id, "loan_approval", content, { name: "renamed.pdf" });
    expect(again.status).toBe(200);
    expect(item(again.body, "loan_approval").versions).toHaveLength(1);
  });
});

describe("whose documents", () => {
  it("agents reach only their own transactions' documents", async () => {
    const others = await openTransaction(false);
    const uploaded = await upload("coordinator", others, "loan_approval", pdf("Not Riley's"));
    const documentId = latest(uploaded.body, "loan_approval").id;
    expect((await get("agent", `/transactions/${others}/documents`)).status).toBe(404);
    expect((await get("agent", `/transactions/${others}/documents/${documentId}/content`)).status).toBe(404);
    expect((await upload("agent", others, "appraisal_report", pdf("Mine?"))).status).toBe(404);

    // Nor does a transaction of their own open another one's document.
    const own = await openTransaction();
    expect((await get("agent", `/transactions/${own}/documents/${documentId}/content`)).status).toBe(404);
  });
});
