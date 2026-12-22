import { describe, expect, test } from "@jest/globals";
import { AUDIT_ACTIONS } from "./audit.js";
import { CHECKLIST_ITEM_TITLES, ChecklistItemType, ComplianceFile, ComplianceFilesQuery, ReviewDocumentRequest, UploadDocumentQuery } from "./documents.js";

describe("requests", () => {
  test("an upload names one of the six items", () => {
    expect(UploadDocumentQuery.parse({ item: "loan_approval" })).toEqual({ item: "loan_approval" });
    expect(UploadDocumentQuery.safeParse({ item: "selfie" }).error?.issues[0]).toMatchObject({ path: ["item"], message: "Choose an item on the checklist." });
    expect(UploadDocumentQuery.safeParse({}).success).toBe(false);
  });

  test("only a rejection needs a reason", () => {
    expect(ReviewDocumentRequest.parse({ decision: "accepted" })).toEqual({ decision: "accepted" });
    expect(ReviewDocumentRequest.parse({ decision: "rejected", reason: " Blurred " })).toEqual({ decision: "rejected", reason: "Blurred" });
    for (const reason of [undefined, "  "]) {
      expect(ReviewDocumentRequest.safeParse({ decision: "rejected", reason }).error?.issues[0]).toMatchObject({ path: ["reason"], message: "Give a reason." });
    }
    expect(ReviewDocumentRequest.safeParse({ decision: "rejected", reason: "x".repeat(501) }).success).toBe(false);
    expect(ReviewDocumentRequest.safeParse({ decision: "maybe" }).error?.issues[0]).toMatchObject({ path: ["decision"], message: "Accept or reject." });
  });

  test("the reviewer's list defaults to its first page, in any state", () => {
    expect(ComplianceFilesQuery.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(ComplianceFilesQuery.parse({ state: "needs_review", page: "2" })).toEqual({ state: "needs_review", page: 2, pageSize: 20 });
    expect(ComplianceFilesQuery.safeParse({ state: "lost" }).success).toBe(false);
  });
});

test("every item has a title", () => {
  expect(ChecklistItemType.options.map((item) => CHECKLIST_ITEM_TITLES[item])).toEqual([
    "Purchase agreement",
    "Seller's disclosure",
    "Inspection report",
    "Appraisal report",
    "Loan approval",
    "Closing disclosure",
  ]);
});

test("a file without a checklist has no state", () => {
  const items = ChecklistItemType.options.map((type) => ({ type, signedBy: [], status: "missing", versions: [] }));
  expect(ComplianceFile.parse({ transactionId: "t-1", items })).toEqual({ transactionId: "t-1", items });
});

test("the Audit log can filter by every new action, and by the permissions a refusal names", () => {
  expect(AUDIT_ACTIONS).toEqual(
    expect.arrayContaining([
      "document.upload",
      "checklist.generate",
      "signature.request",
      "signature.record",
      "document.accept",
      "document.reject",
      "checklist.approve",
      "checklist.manage",
      "compliance.review",
    ]),
  );
});

test("the Audit log can filter by the commission actions, and by the permissions a refusal names", () => {
  expect(AUDIT_ACTIONS).toEqual(
    expect.arrayContaining([
      "commission.calculate", "commission.submit", "commission.approve", "commission.reject",
      "payout.generate", "payout.pay", "plan.create", "commission.read", "commission.prepare", "commission.plans",
    ]),
  );
  expect(new Set(AUDIT_ACTIONS).size).toBe(AUDIT_ACTIONS.length);
});
