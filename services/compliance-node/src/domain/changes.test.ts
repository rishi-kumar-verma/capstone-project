import { describe, expect, it } from "@jest/globals";
import {
  accept,
  acceptedFile,
  after,
  approvedFile,
  AT,
  emptyFile,
  facts,
  generate,
  latest,
  newDocument,
  reject,
  sign,
  stamp,
  upload,
} from "../test-files.js";
import {
  applyChange,
  decideApproval,
  decideGenerate,
  decideReview,
  decideSend,
  decideSignature,
  decideUpload,
  describeChange,
  NotInFile,
  Refused,
  type Change,
} from "./changes.js";
import type { ComplianceFile } from "./checklist.js";

const INACTIVE = "This transaction is not active, so its documents can't change.";
const APPROVED = "This file is approved, so its documents can't change.";
const NO_CHECKLIST = "Generate the checklist first.";
const closed = facts({ active: false });

describe("what stops every change", () => {
  const file = sign(upload(generate(emptyFile()), "purchase_agreement"), "purchase_agreement");
  const doc = latest(file, "purchase_agreement");
  const changes: [string, (f: ComplianceFile, t: typeof closed) => unknown][] = [
    ["uploading", (f, t) => decideUpload(f, t, stamp(), newDocument("loan_approval"))],
    ["sending", (f, t) => decideSend(f, t, stamp(), doc.id)],
    ["signing", (f, t) => decideSignature(f, t, stamp(), doc.signers[0]!.id)],
    ["reviewing", (f, t) => decideReview(f, t, stamp(), doc.id, { decision: "accepted" })],
  ];

  it.each(changes)("%s is refused when the transaction is not active", (_name, run) => {
    expect(() => run(file, closed)).toThrow(Refused);
    expect(() => run(file, closed)).toThrow(INACTIVE);
  });

  it.each(changes)("%s is refused once the file is approved", (_name, run) => {
    expect(() => run(approvedFile(), facts())).toThrow(Refused);
    expect(() => run(approvedFile(), facts())).toThrow(APPROVED);
  });

  it("uploading the same bytes again is refused too once the file is approved", () => {
    const approved = approvedFile();
    const same = newDocument("loan_approval", { sha256: latest(approved, "loan_approval").sha256 });
    expect(() => decideUpload(approved, facts(), stamp(), same)).toThrow(APPROVED);
  });

  it("generating and approving need an active transaction, but repeating them does not", () => {
    expect(() => decideGenerate(emptyFile(), closed, stamp())).toThrow(INACTIVE);
    expect(() => decideApproval(acceptedFile(), closed, stamp())).toThrow(INACTIVE);
    expect(decideGenerate(approvedFile(), closed, stamp())).toBeUndefined();
    expect(decideApproval(approvedFile(), closed, stamp())).toBeUndefined();
  });
});

describe("uploading", () => {
  it("adds the item's next version, before or after the checklist", () => {
    const first = upload(emptyFile(), "loan_approval");
    expect(latest(first, "loan_approval")).toMatchObject({ version: 1, uploadedBy: "u-coordinator", uploadedAt: AT, signers: [] });
    const second = upload(generate(first), "loan_approval");
    expect(latest(second, "loan_approval").version).toBe(2);
    expect(second.versions).toHaveLength(2);
  });

  it("adds nothing for the same bytes as the latest version", () => {
    const file = upload(emptyFile(), "loan_approval", { sha256: "same" });
    const again = newDocument("loan_approval", { sha256: "same" });
    expect(decideUpload(file, facts(), stamp(), again)).toBeUndefined();
    // On another item, or after a different version, the same bytes are a new version.
    expect(decideUpload(file, facts(), stamp(), newDocument("appraisal_report", { sha256: "same" }))).toBeDefined();
    expect(decideUpload(upload(file, "loan_approval"), facts(), stamp(), again)).toMatchObject({ document: { version: 3 } });
  });

  it("refuses the file that was rejected", () => {
    const rejected = reject(upload(generate(emptyFile()), "loan_approval", { sha256: "same" }), "loan_approval");
    expect(() => decideUpload(rejected, facts(), stamp(), newDocument("loan_approval", { sha256: "same" }))).toThrow(
      "This is the file that was rejected. Upload a corrected one.",
    );
  });

  it("starts the new version without signatures or a review", () => {
    const signed = sign(upload(generate(emptyFile()), "purchase_agreement"), "purchase_agreement");
    const replaced = latest(upload(reject(signed, "purchase_agreement"), "purchase_agreement"), "purchase_agreement");
    expect(replaced).toMatchObject({ version: 2, signers: [] });
    expect(replaced.sentAt).toBeUndefined();
    expect(replaced.review).toBeUndefined();
  });
});

describe("generating the checklist", () => {
  it("copies the address and closing date, once", () => {
    expect(decideGenerate(emptyFile(), facts(), stamp())).toEqual({
      kind: "generate",
      address: "12 Harbour St",
      closingDate: "2027-02-15",
      checklist: { generatedBy: "u-coordinator", generatedAt: AT },
    });
    expect(decideGenerate(generate(emptyFile()), facts(), stamp())).toBeUndefined();
  });
});

describe("signing", () => {
  const file = upload(generate(emptyFile()), "seller_disclosure");
  const doc = latest(file, "seller_disclosure");
  const sent = after(file, decideSend(file, facts(), stamp(), doc.id));

  it("asks every matching party, in the item's order of roles", () => {
    expect(latest(sent, "seller_disclosure").sentAt).toBe(AT);
    expect(latest(sent, "seller_disclosure").signers).toEqual([
      { id: expect.any(String), role: "seller", name: "Sam Seller" },
      { id: expect.any(String), role: "buyer", name: "Alex Buyer" },
      { id: expect.any(String), role: "buyer", name: "Blake Buyer" },
    ]);
    expect(decideSend(sent, facts(), stamp(), doc.id)).toBeUndefined();
  });

  it("needs the checklist, an item that is signed, and the latest version", () => {
    const early = upload(emptyFile(), "seller_disclosure");
    expect(() => decideSend(early, facts(), stamp(), latest(early, "seller_disclosure").id)).toThrow(NO_CHECKLIST);
    const unsigned = upload(file, "loan_approval");
    expect(() => decideSend(unsigned, facts(), stamp(), latest(unsigned, "loan_approval").id)).toThrow("Loan approval doesn't need signatures.");
    expect(() => decideSend(upload(file, "seller_disclosure"), facts(), stamp(), doc.id)).toThrow("A newer version was uploaded. Send that one.");
    expect(() => decideSend(file, facts(), stamp(), "nope")).toThrow(NotInFile);
  });

  it("records each signature once, with who recorded it", () => {
    const signer = latest(sent, "seller_disclosure").signers[0]!;
    const signed = after(sent, decideSignature(sent, facts(), stamp("u-coordinator", "2027-01-06T09:00:00.000Z"), signer.id));
    expect(latest(signed, "seller_disclosure").signers[0]).toMatchObject({ signedAt: "2027-01-06T09:00:00.000Z", recordedBy: "u-coordinator" });
    expect(latest(signed, "seller_disclosure").signers[1]!.signedAt).toBeUndefined();
    expect(decideSignature(signed, facts(), stamp(), signer.id)).toBeUndefined();
    expect(() => decideSignature(sent, facts(), stamp(), "nope")).toThrow(NotInFile);
  });

  it("can't record a signature on a version that was replaced", () => {
    const replaced = upload(sent, "seller_disclosure");
    expect(() => decideSignature(replaced, facts(), stamp(), latest(sent, "seller_disclosure").signers[0]!.id)).toThrow(
      "A newer version was uploaded. Send that one.",
    );
  });

  it("stays possible on a rejected version", () => {
    expect(() => sign(reject(file, "seller_disclosure"), "seller_disclosure")).not.toThrow();
  });

  it("needs the checklist, even for a signer it can't find", () => {
    const early = upload(emptyFile(), "seller_disclosure");
    expect(() => decideSignature(early, facts(), stamp(), "nope")).toThrow(NO_CHECKLIST);
  });
});

describe("reviewing", () => {
  const file = upload(generate(emptyFile()), "loan_approval");
  const doc = latest(file, "loan_approval");
  const reviewer = stamp("u-compliance");

  it("keeps the latest decision, and a repeat changes nothing", () => {
    const accepted = accept(file, "loan_approval");
    expect(latest(accepted, "loan_approval").review).toEqual({ decision: "accepted", reviewerId: "u-compliance", decidedAt: AT });
    expect(decideReview(accepted, facts(), reviewer, doc.id, { decision: "accepted" })).toBeUndefined();

    const changed = reject(accepted, "loan_approval", "Wrong lender");
    expect(latest(changed, "loan_approval").review).toMatchObject({ decision: "rejected", reason: "Wrong lender" });
    expect(decideReview(changed, facts(), reviewer, doc.id, { decision: "rejected", reason: "Wrong lender" })).toBeUndefined();
    expect(decideReview(changed, facts(), reviewer, doc.id, { decision: "rejected", reason: "Wrong amount" })).toBeDefined();
  });

  it("needs the checklist and the latest version", () => {
    const early = upload(emptyFile(), "loan_approval");
    expect(() => decideReview(early, facts(), reviewer, latest(early, "loan_approval").id, { decision: "accepted" })).toThrow(NO_CHECKLIST);
    expect(() => decideReview(upload(file, "loan_approval"), facts(), reviewer, doc.id, { decision: "accepted" })).toThrow(
      "A newer version was uploaded. Review that one.",
    );
    expect(() => decideReview(file, facts(), reviewer, "nope", { decision: "accepted" })).toThrow(NotInFile);
  });

  it("accepts only when every signature is in, and counts the missing ones", () => {
    const unsent = upload(generate(emptyFile()), "purchase_agreement");
    const { id } = latest(unsent, "purchase_agreement");
    const accepting = (f: ComplianceFile) => () => decideReview(f, facts(), reviewer, id, { decision: "accepted" });
    expect(accepting(unsent)).toThrow("Waiting for 3 more signatures.");

    let partly = after(unsent, decideSend(unsent, facts(), stamp(), id));
    for (const signer of latest(partly, "purchase_agreement").signers.slice(0, 2)) {
      partly = after(partly, decideSignature(partly, facts(), stamp(), signer.id));
    }
    expect(accepting(partly)).toThrow("Waiting for 1 more signature.");

    // Rejecting waits for nobody.
    expect(decideReview(unsent, facts(), reviewer, id, { decision: "rejected", reason: "Wrong form" })).toBeDefined();
  });
});

describe("approving the file", () => {
  it("needs the checklist and all six items accepted", () => {
    expect(() => decideApproval(emptyFile(), facts(), stamp())).toThrow(NO_CHECKLIST);
    expect(() => decideApproval(generate(emptyFile()), facts(), stamp())).toThrow("6 items are not accepted yet.");
    expect(() => decideApproval(upload(acceptedFile(), "loan_approval"), facts(), stamp())).toThrow("1 item is not accepted yet.");
  });

  it("stamps the checklist, once", () => {
    const file = acceptedFile();
    const approved = after(file, decideApproval(file, facts(), stamp("u-compliance")));
    expect(approved.checklist).toMatchObject({ approvedBy: "u-compliance", approvedAt: AT, generatedBy: "u-coordinator" });
    expect(decideApproval(approved, facts(), stamp())).toBeUndefined();
  });
});

describe("what the audit trail says", () => {
  const said = (file: ComplianceFile, change: Change | undefined) => describeChange(applyChange(file, change!), change!);

  it("names the action, and the item by its title", () => {
    const uploaded = upload(generate(emptyFile()), "purchase_agreement");
    const { id } = latest(uploaded, "purchase_agreement");
    const item = { item: "Purchase agreement", version: "1" };

    const disclosure = newDocument("seller_disclosure", { sha256: "abc" });
    expect(said(uploaded, decideUpload(uploaded, facts(), stamp(), disclosure))).toEqual({
      action: "document.upload",
      details: { item: "Seller's disclosure", version: "1", sha256: "abc" },
    });
    expect(said(emptyFile(), decideGenerate(emptyFile(), facts(), stamp()))).toEqual({ action: "checklist.generate", details: {} });

    const send = decideSend(uploaded, facts(), stamp(), id);
    expect(said(uploaded, send)).toEqual({ action: "signature.request", details: { ...item, signers: "3" } });
    const sent = after(uploaded, send);
    const signature = decideSignature(sent, facts(), stamp(), latest(sent, "purchase_agreement").signers[0]!.id);
    expect(said(sent, signature)).toEqual({ action: "signature.record", details: { ...item, signer: "Alex Buyer" } });

    const signed = sign(uploaded, "purchase_agreement");
    expect(said(signed, decideReview(signed, facts(), stamp(), id, { decision: "accepted" }))).toEqual({ action: "document.accept", details: item });
    expect(said(signed, decideReview(signed, facts(), stamp(), id, { decision: "rejected", reason: "Blurred" }))).toEqual({
      action: "document.reject",
      details: { ...item, reason: "Blurred" },
    });
    const accepted = acceptedFile();
    expect(said(accepted, decideApproval(accepted, facts(), stamp()))).toEqual({ action: "checklist.approve", details: {} });
  });
});
