import { describe, expect, it } from "@jest/globals";
import { checkUpload, checkVerdict, Invalid, MAX_DOCUMENT_BYTES } from "./input.js";

const PDF = Buffer.from("%PDF-1.4\n");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

const problems = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    if (err instanceof Invalid) return err.problems;
    throw err;
  }
  return [];
};

describe("checkUpload", () => {
  it.each([
    ["application/pdf", PDF],
    ["image/png", PNG],
    ["image/jpeg", JPEG],
  ])("takes the type %s from the first bytes, whatever the name says", (contentType, content) => {
    expect(checkUpload({ fileName: "notes.txt", content })).toEqual({ fileName: "notes.txt", contentType });
  });

  it.each([
    ["an empty file", Buffer.alloc(0), "The file is empty."],
    ["a renamed text file", Buffer.from("hello"), "Upload a PDF, PNG or JPEG file."],
    ["a PDF that doesn't start at the first byte", Buffer.concat([Buffer.from(" "), PDF]), "Upload a PDF, PNG or JPEG file."],
    ["a file over 10 MB", Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES)]), "The file is larger than 10 MB."],
  ])("refuses %s", (_name, content, message) => {
    expect(problems(() => checkUpload({ fileName: "a.pdf", content }))).toEqual([{ field: "content", message }]);
  });

  it("accepts exactly 10 MB", () => {
    const content = Buffer.concat([PDF, Buffer.alloc(MAX_DOCUMENT_BYTES - PDF.length)]);
    expect(checkUpload({ fileName: "a.pdf", content }).contentType).toBe("application/pdf");
  });

  it.each([
    ["C:\\Users\\casey\\deal.pdf", "deal.pdf"],
    ["../../etc/deal.pdf", "deal.pdf"],
    ["  de\u0000al\u001f.pdf\r\n", "deal.pdf"],
    ["Überweisung 🏠.pdf", "Überweisung 🏠.pdf"],
  ])("keeps only the name of %j", (fileName, expected) => {
    expect(checkUpload({ fileName, content: PDF }).fileName).toBe(expected);
  });

  it.each(["", "   ", "folder/", "x".repeat(201)])("refuses the name %j", (fileName) => {
    expect(problems(() => checkUpload({ fileName, content: PDF }))).toEqual([
      { field: "fileName", message: "Use a file name of 1 to 200 characters." },
    ]);
  });

  it("counts characters, not UTF-16 units", () => {
    expect(checkUpload({ fileName: "🏠".repeat(200), content: PDF }).fileName).toHaveLength(400);
  });

  it("reports every problem, and says the first in its message", () => {
    const run = () => checkUpload({ fileName: "", content: Buffer.alloc(0) });
    expect(problems(run).map((p) => p.field)).toEqual(["content", "fileName"]);
    expect(run).toThrow("The file is empty.");
  });
});

describe("checkVerdict", () => {
  it("drops a reason given with an acceptance", () => {
    expect(checkVerdict({ decision: "accepted", reason: "looks fine" })).toEqual({ decision: "accepted" });
  });

  it("trims a rejection's reason", () => {
    expect(checkVerdict({ decision: "rejected", reason: "  Page 3 is missing " })).toEqual({ decision: "rejected", reason: "Page 3 is missing" });
  });

  it("removes control characters from a rejection's reason (Postgres refuses NUL)", () => {
    expect(checkVerdict({ decision: "rejected", reason: "\u0000 Page 3\u0000 is missing\u001f \r\n" })).toEqual({ decision: "rejected", reason: "Page 3 is missing" });
    expect(checkVerdict({ decision: "rejected", reason: `${"x".repeat(500)}\u0000` }).reason).toHaveLength(500);
  });

  it.each([
    [undefined, "Give a reason."],
    ["  ", "Give a reason."],
    ["\u0000\u0007 \u007f", "Give a reason."],
    ["x".repeat(501), "Use at most 500 characters."],
  ])("refuses a rejection with the reason %j", (reason, message) => {
    expect(problems(() => checkVerdict({ decision: "rejected", reason }))).toEqual([{ field: "reason", message }]);
  });
});
