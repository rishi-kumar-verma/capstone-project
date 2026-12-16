// The rules for changing a transaction's file (ADR-011). Each decide… function looks at the file as it stands and
// answers the change to make, or undefined when the request repeats what is already so. It throws Refused or
// NotInFile when the change is not allowed. Pure functions: the store runs them under the file's lock.
import {
  ITEMS,
  itemDefinition,
  summarize,
  versionsOf,
  type Checklist,
  type ComplianceFile,
  type DocumentVersion,
  type ItemDefinition,
  type Review,
  type Signer,
  type SignerRole,
} from "./checklist.js";
import type { Verdict } from "./input.js";

/** What the rules need to know about the transaction, read from transaction-go just before the change. */
export interface TransactionFacts {
  active: boolean;
  address: string;
  /** YYYY-MM-DD */
  closingDate: string;
  /** Its buyers and sellers. */
  parties: { role: SignerRole; name: string }[];
}

/** Who makes the change, when, and ids for what it creates. */
export interface Stamp {
  by: string;
  at: string;
  newId: () => string;
}

/** An upload already stored under objectKey, waiting for its row. */
export type NewDocument = Pick<DocumentVersion, "id" | "item" | "fileName" | "contentType" | "sizeBytes" | "sha256" | "objectKey">;

export type Change =
  | { kind: "upload"; document: DocumentVersion }
  | { kind: "generate"; checklist: Checklist; address: string; closingDate: string }
  | { kind: "send"; documentId: string; envelopeId: string; sentBy: string; sentAt: string; signers: Signer[] }
  | { kind: "sign"; documentId: string; signerId: string; signedAt: string; recordedBy: string }
  | { kind: "review"; documentId: string; reviewId: string; review: Review }
  | { kind: "approve"; approvedBy: string; approvedAt: string };

/** The rules don't allow it. The message is for the user. */
export class Refused extends Error {}
/** The file has no such document or signer. */
export class NotInFile extends Error {}

function refuseIfInactive(facts: TransactionFacts): void {
  if (!facts.active) throw new Refused("This transaction is not active, so its documents can't change.");
}

function refuseIfLocked(file: ComplianceFile, facts: TransactionFacts): void {
  refuseIfInactive(facts);
  if (file.checklist?.approvedAt) throw new Refused("This file is approved, so its documents can't change.");
}

function requireChecklist(file: ComplianceFile): Checklist {
  if (!file.checklist) throw new Refused("Generate the checklist first.");
  return file.checklist;
}

function findDocument(file: ComplianceFile, documentId: string): DocumentVersion {
  const document = file.versions.find((v) => v.id === documentId);
  if (!document) throw new NotInFile(`document ${documentId} not found`);
  return document;
}

function requireLatest(file: ComplianceFile, document: DocumentVersion, instead: "Send" | "Review"): void {
  if (versionsOf(file, document.item)[0]!.id !== document.id) throw new Refused(`A newer version was uploaded. ${instead} that one.`);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Everybody who signs the item, in its order of roles. */
function partiesToSign(item: ItemDefinition, facts: TransactionFacts) {
  return item.signedBy.flatMap((role) => facts.parties.filter((p) => p.role === role));
}

function missingSignatures(document: DocumentVersion, facts: TransactionFacts): number {
  const item = itemDefinition(document.item);
  if (item.signedBy.length === 0) return 0;
  return document.sentAt ? document.signers.filter((s) => !s.signedAt).length : partiesToSign(item, facts).length;
}

export function decideUpload(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp, upload: NewDocument): Change | undefined {
  refuseIfLocked(file, facts);
  const latest = versionsOf(file, upload.item)[0];
  if (latest?.sha256 === upload.sha256) {
    if (latest.review?.decision === "rejected") throw new Refused("This is the file that was rejected. Upload a corrected one.");
    return undefined;
  }
  const version = (latest?.version ?? 0) + 1;
  return { kind: "upload", document: { ...upload, version, uploadedBy: stamp.by, uploadedAt: stamp.at, signers: [] } };
}

export function decideGenerate(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp): Change | undefined {
  if (file.checklist) return undefined;
  refuseIfInactive(facts);
  return {
    kind: "generate",
    checklist: { generatedBy: stamp.by, generatedAt: stamp.at },
    address: facts.address,
    closingDate: facts.closingDate,
  };
}

export function decideSend(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp, documentId: string): Change | undefined {
  refuseIfLocked(file, facts);
  const document = findDocument(file, documentId);
  requireChecklist(file);
  const item = itemDefinition(document.item);
  if (item.signedBy.length === 0) throw new Refused(`${item.title} doesn't need signatures.`);
  requireLatest(file, document, "Send");
  if (document.sentAt) return undefined;
  const signers = partiesToSign(item, facts).map(({ role, name }) => ({ id: stamp.newId(), role, name }));
  return { kind: "send", documentId, envelopeId: stamp.newId(), sentBy: stamp.by, sentAt: stamp.at, signers };
}

export function decideSignature(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp, signerId: string): Change | undefined {
  refuseIfLocked(file, facts);
  requireChecklist(file);
  const document = file.versions.find((v) => v.signers.some((s) => s.id === signerId));
  if (!document) throw new NotInFile(`signer ${signerId} not found`);
  requireLatest(file, document, "Send");
  if (document.signers.find((s) => s.id === signerId)!.signedAt) return undefined;
  return { kind: "sign", documentId: document.id, signerId, signedAt: stamp.at, recordedBy: stamp.by };
}

export function decideReview(
  file: ComplianceFile,
  facts: TransactionFacts,
  stamp: Stamp,
  documentId: string,
  verdict: Verdict,
): Change | undefined {
  refuseIfLocked(file, facts);
  const document = findDocument(file, documentId);
  requireChecklist(file);
  requireLatest(file, document, "Review");
  if (document.review?.decision === verdict.decision && document.review.reason === verdict.reason) return undefined;
  const missing = missingSignatures(document, facts);
  if (verdict.decision === "accepted" && missing > 0) {
    throw new Refused(`Waiting for ${plural(missing, "more signature", "more signatures")}.`);
  }
  return { kind: "review", documentId, reviewId: stamp.newId(), review: { ...verdict, reviewerId: stamp.by, decidedAt: stamp.at } };
}

export function decideApproval(file: ComplianceFile, facts: TransactionFacts, stamp: Stamp): Change | undefined {
  if (requireChecklist(file).approvedAt) return undefined;
  refuseIfInactive(facts);
  const open = ITEMS.length - summarize(file).acceptedItems;
  if (open > 0) throw new Refused(`${plural(open, "item is", "items are")} not accepted yet.`);
  return { kind: "approve", approvedBy: stamp.by, approvedAt: stamp.at };
}

const withDocument = (file: ComplianceFile, documentId: string, update: (v: DocumentVersion) => DocumentVersion): ComplianceFile => ({
  ...file,
  versions: file.versions.map((v) => (v.id === documentId ? update(v) : v)),
});

/** The file as it stands after the change. The store writes the same change to its tables. */
export function applyChange(file: ComplianceFile, change: Change): ComplianceFile {
  switch (change.kind) {
    case "upload":
      return { ...file, versions: [change.document, ...file.versions] };
    case "generate":
      return { ...file, checklist: change.checklist };
    case "send":
      return withDocument(file, change.documentId, (v) => ({ ...v, sentAt: change.sentAt, signers: change.signers }));
    case "sign": {
      const { signerId, signedAt, recordedBy } = change;
      return withDocument(file, change.documentId, (v) => ({
        ...v,
        signers: v.signers.map((s) => (s.id === signerId ? { ...s, signedAt, recordedBy } : s)),
      }));
    }
    case "review":
      return withDocument(file, change.documentId, (v) => ({ ...v, review: change.review }));
    case "approve":
      return { ...file, checklist: { ...file.checklist!, approvedBy: change.approvedBy, approvedAt: change.approvedAt } };
  }
}

/** The audit trail's words for a change, given the file after it. File names stay out: they can be personal. */
export function describeChange(file: ComplianceFile, change: Change): { action: string; details: Record<string, string> } {
  const named = (document: DocumentVersion) => ({ item: itemDefinition(document.item).title, version: String(document.version) });
  switch (change.kind) {
    case "upload":
      return { action: "document.upload", details: { ...named(change.document), sha256: change.document.sha256 } };
    case "generate":
      return { action: "checklist.generate", details: {} };
    case "send":
      return {
        action: "signature.request",
        details: { ...named(findDocument(file, change.documentId)), signers: String(change.signers.length) },
      };
    case "sign": {
      const document = findDocument(file, change.documentId);
      return {
        action: "signature.record",
        details: { ...named(document), signer: document.signers.find((s) => s.id === change.signerId)!.name },
      };
    }
    case "review": {
      const { decision, reason } = change.review;
      const details = named(findDocument(file, change.documentId));
      return decision === "accepted" ? { action: "document.accept", details } : { action: "document.reject", details: { ...details, reason: reason ?? "" } };
    }
    case "approve":
      return { action: "checklist.approve", details: {} };
  }
}
