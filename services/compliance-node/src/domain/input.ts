// What may come in: an uploaded file and a reviewer's decision. Pure functions.
import type { ReviewDecision } from "./checklist.js";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_NAME = 200;
const MAX_REASON = 500;

export interface Problem {
  field: string;
  message: string;
}

/** Input that can't be used. Its message is the first problem's, ready to show. */
export class Invalid extends Error {
  constructor(readonly problems: Problem[]) {
    super(problems[0]!.message);
    this.name = "Invalid";
  }
}

const SIGNATURES: readonly [contentType: string, firstBytes: Buffer][] = [
  ["application/pdf", Buffer.from("%PDF-")],
  ["image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
  ["image/jpeg", Buffer.from([0xff, 0xd8, 0xff])],
];

/** The type a file's first bytes say it is. The browser's type and the file's name decide nothing. */
function contentTypeOf(content: Buffer): string | undefined {
  return SIGNATURES.find(([, firstBytes]) => content.subarray(0, firstBytes.length).equals(firstBytes))?.[0];
}

/** The text without control characters and outer spaces. Postgres refuses NUL. */
const cleanText = (text: string) => text.replace(/\p{Cc}/gu, "").trim();

/** The name without any folder path or control characters. */
function cleanName(fileName: string): string {
  return cleanText(fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1));
}

const characters = (text: string) => Array.from(text).length;

/** The name and type to store, or Invalid with every problem. */
export function checkUpload(upload: { fileName: string; content: Buffer }): { fileName: string; contentType: string } {
  const problems: Problem[] = [];
  const { length } = upload.content;
  const contentType = contentTypeOf(upload.content);
  if (length === 0) problems.push({ field: "content", message: "The file is empty." });
  else if (length > MAX_DOCUMENT_BYTES) problems.push({ field: "content", message: "The file is larger than 10 MB." });
  else if (!contentType) problems.push({ field: "content", message: "Upload a PDF, PNG or JPEG file." });

  const fileName = cleanName(upload.fileName);
  if (!fileName || characters(fileName) > MAX_NAME) {
    problems.push({ field: "fileName", message: `Use a file name of 1 to ${MAX_NAME} characters.` });
  }

  if (problems.length > 0) throw new Invalid(problems);
  return { fileName, contentType: contentType! };
}

/** A reviewer's decision; only a rejection has a reason. */
export interface Verdict {
  decision: ReviewDecision;
  reason?: string;
}

export function checkVerdict({ decision, reason }: Verdict): Verdict {
  if (decision === "accepted") return { decision };
  const cleaned = cleanText(reason ?? "");
  if (!cleaned) throw new Invalid([{ field: "reason", message: "Give a reason." }]);
  if (characters(cleaned) > MAX_REASON) throw new Invalid([{ field: "reason", message: `Use at most ${MAX_REASON} characters.` }]);
  return { decision, reason: cleaned };
}
