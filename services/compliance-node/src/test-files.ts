// Builders for tests: a transaction's facts, stamps, and files in each state a rule can meet.
import { randomUUID } from "node:crypto";
import {
  applyChange,
  decideApproval,
  decideGenerate,
  decideReview,
  decideSend,
  decideSignature,
  decideUpload,
  type Change,
  type NewDocument,
  type Stamp,
  type TransactionFacts,
} from "./domain/changes.js";
import { ITEMS, versionsOf, type ComplianceFile, type ItemKey } from "./domain/checklist.js";
import type { ComplianceFilesDeps } from "./compliance-files.js";
import type { Actor } from "./file-store.js";

export const TRANSACTION = "11111111-1111-4111-8111-111111111111";
export const AT = "2027-01-05T10:00:00.000Z";

export const facts = (over: Partial<TransactionFacts> = {}): TransactionFacts => ({
  active: true,
  address: "12 Harbour St",
  closingDate: "2027-02-15",
  parties: [
    { role: "buyer", name: "Alex Buyer" },
    { role: "buyer", name: "Blake Buyer" },
    { role: "seller", name: "Sam Seller" },
  ],
  ...over,
});

export const stamp = (by = "u-coordinator", at = AT): Stamp => ({ by, at, newId: randomUUID });

export const emptyFile = (transactionId = TRANSACTION): ComplianceFile => ({ transactionId, versions: [] });

export const newDocument = (item: ItemKey, over: Partial<NewDocument> = {}): NewDocument => {
  const id = over.id ?? randomUUID();
  return {
    id,
    item,
    fileName: `${item}.pdf`,
    contentType: "application/pdf",
    sizeBytes: 1000,
    sha256: `sha-${id}`,
    objectKey: `transactions/${TRANSACTION}/${id}`,
    ...over,
  };
};

/** The file after a change that must not be a repeat. */
export function after(file: ComplianceFile, change: Change | undefined): ComplianceFile {
  if (!change) throw new Error("expected a change, got a repeat");
  return applyChange(file, change);
}

export const latest = (file: ComplianceFile, item: ItemKey) => versionsOf(file, item)[0]!;

export const upload = (file: ComplianceFile, item: ItemKey, over: Partial<NewDocument> = {}) =>
  after(file, decideUpload(file, facts(), stamp(), newDocument(item, over)));

export const generate = (file: ComplianceFile) => after(file, decideGenerate(file, facts(), stamp()));

/** Sends the item's latest version and records every signature. */
export function sign(file: ComplianceFile, item: ItemKey): ComplianceFile {
  let next = after(file, decideSend(file, facts(), stamp(), latest(file, item).id));
  for (const signer of latest(next, item).signers) next = after(next, decideSignature(next, facts(), stamp(), signer.id));
  return next;
}

export const accept = (file: ComplianceFile, item: ItemKey) =>
  after(file, decideReview(file, facts(), stamp("u-compliance"), latest(file, item).id, { decision: "accepted" }));

export const reject = (file: ComplianceFile, item: ItemKey, reason = "Page 3 is missing") =>
  after(file, decideReview(file, facts(), stamp("u-compliance"), latest(file, item).id, { decision: "rejected", reason }));

/** Every item uploaded, signed and accepted: ready to approve. */
export function acceptedFile(): ComplianceFile {
  let file = generate(emptyFile());
  for (const item of ITEMS) {
    file = upload(file, item.key);
    if (item.signedBy.length > 0) file = sign(file, item.key);
    file = accept(file, item.key);
  }
  return file;
}

export const approvedFile = () => {
  const file = acceptedFile();
  return after(file, decideApproval(file, facts(), stamp("u-compliance")));
};

/** Bytes that start like a PDF. */
export const pdfBytes = (text = "hello") => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/** Everything ComplianceFiles works with, in memory. The store runs the real rules. */
export function fakes(over: Partial<ComplianceFilesDeps> = {}) {
  const files = new Map<string, ComplianceFile>();
  const objects = new Map<string, Buffer>();
  const actors: Actor[] = [];
  const load = async (t: string) => files.get(t) ?? emptyFile(t);
  const deps: ComplianceFilesDeps = {
    store: {
      load,
      change: async (t, actor, decide) => {
        const file = await load(t);
        const change = decide(file, AT);
        if (!change) return { file, changed: false };
        const next = applyChange(file, change);
        files.set(t, next);
        actors.push(actor);
        return { file: next, changed: true };
      },
      document: async (t, id) => files.get(t)?.versions.find((v) => v.id === id),
      isSaved: async (t, id) => files.get(t)?.versions.some((v) => v.id === id) ?? false,
      list: async () => ({ items: [], total: 0 }),
    },
    storage: {
      put: async (key, content) => void objects.set(key, content),
      get: async (key) => {
        const content = objects.get(key);
        if (!content) throw new Error("no such key");
        return content;
      },
      remove: async (key) => void objects.delete(key),
    },
    readTransaction: async () => facts(),
    ...over,
  };
  return { deps, files, objects, actors };
}
