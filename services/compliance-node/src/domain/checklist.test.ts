import { describe, expect, it } from "@jest/globals";
import { accept, acceptedFile, after, approvedFile, emptyFile, facts, generate, latest, reject, sign, stamp, upload } from "../test-files.js";
import { decideSend } from "./changes.js";
import { itemDefinition, ITEMS, itemStatus, summarize, versionsOf, type ComplianceFile, type ItemKey } from "./checklist.js";

const status = (file: ComplianceFile, item: ItemKey) => itemStatus(itemDefinition(item), versionsOf(file, item)[0]);

describe("the checklist", () => {
  it("has six items, and says who signs each", () => {
    expect(ITEMS.map((i) => [i.title, i.signedBy])).toEqual([
      ["Purchase agreement", ["buyer", "seller"]],
      ["Seller's disclosure", ["seller", "buyer"]],
      ["Inspection report", []],
      ["Appraisal report", []],
      ["Loan approval", []],
      ["Closing disclosure", ["buyer"]],
    ]);
  });

  it("lists an item's versions newest first", () => {
    const file = upload(upload(upload(emptyFile(), "loan_approval"), "inspection_report"), "loan_approval");
    expect(versionsOf(file, "loan_approval").map((v) => v.version)).toEqual([2, 1]);
    expect(versionsOf(file, "closing_disclosure")).toEqual([]);
  });
});

describe("an item's status", () => {
  const generated = generate(emptyFile());

  it("is missing until something is uploaded", () => {
    expect(status(generated, "loan_approval")).toBe("missing");
  });

  it("is ready for review once uploaded, when nobody signs it", () => {
    expect(status(upload(generated, "loan_approval"), "loan_approval")).toBe("ready_for_review");
  });

  it("awaits signatures before it is sent, and until the last one", () => {
    const uploaded = upload(generated, "purchase_agreement");
    expect(status(uploaded, "purchase_agreement")).toBe("awaiting_signatures");
    const sent = after(uploaded, decideSend(uploaded, facts(), stamp(), latest(uploaded, "purchase_agreement").id));
    expect(status(sent, "purchase_agreement")).toBe("awaiting_signatures");
    expect(status(sign(uploaded, "purchase_agreement"), "purchase_agreement")).toBe("ready_for_review");
  });

  it("follows the reviewer's decision on the latest version", () => {
    const uploaded = upload(generated, "loan_approval");
    expect(status(accept(uploaded, "loan_approval"), "loan_approval")).toBe("accepted");
    const rejected = reject(uploaded, "loan_approval");
    expect(status(rejected, "loan_approval")).toBe("rejected");
    expect(status(upload(rejected, "loan_approval"), "loan_approval")).toBe("ready_for_review");
  });

  it("shows a rejection before missing signatures", () => {
    expect(status(reject(upload(generated, "purchase_agreement"), "purchase_agreement"), "purchase_agreement")).toBe("rejected");
  });
});

describe("the file's state", () => {
  const generated = generate(emptyFile());

  it("waits on others while there is nothing to review", () => {
    expect(summarize(generated)).toEqual({ state: "waiting", readyItems: 0, acceptedItems: 0 });
    expect(summarize(upload(generated, "purchase_agreement")).state).toBe("waiting");
    const oneAccepted = accept(upload(generated, "loan_approval"), "loan_approval");
    expect(summarize(oneAccepted)).toEqual({ state: "waiting", readyItems: 0, acceptedItems: 1 });
    expect(summarize(reject(upload(generated, "loan_approval"), "loan_approval")).state).toBe("waiting");
  });

  it("needs review as soon as one item is ready", () => {
    const file = accept(upload(upload(generated, "loan_approval"), "appraisal_report"), "loan_approval");
    expect(summarize(file)).toEqual({ state: "needs_review", readyItems: 1, acceptedItems: 1 });
  });

  it("is ready to approve when all six are accepted, then approved", () => {
    expect(summarize(acceptedFile())).toEqual({ state: "ready_to_approve", readyItems: 0, acceptedItems: 6 });
    expect(summarize(approvedFile())).toEqual({ state: "approved", readyItems: 0, acceptedItems: 6 });
  });
});
