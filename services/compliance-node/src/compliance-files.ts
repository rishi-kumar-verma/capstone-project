// What compliance-node does with a transaction's file (ADR-011): reads the transaction, stores the bytes, and runs
// the rules in the store. Throws the rules' own errors; documents-handler turns them into the contract's exceptions.
import { createHash, randomUUID } from "node:crypto";
import { currentTraceId, dependencyError, type Logger } from "@brokerflow/observability";
import { UUID } from "./audit.js";
import {
  decideApproval,
  decideGenerate,
  decideReview,
  decideSend,
  decideSignature,
  decideUpload,
  NotInFile,
  Refused,
  type Change,
  type NewDocument,
  type Stamp,
  type TransactionFacts,
} from "./domain/changes.js";
import type { ComplianceFile, FileState, ItemKey } from "./domain/checklist.js";
import { checkUpload, checkVerdict, type Verdict } from "./domain/input.js";
import type { Actor, FileStore } from "./file-store.js";
import type { DocumentStorage } from "./storage.js";
import type { ReadTransaction, RequestContext } from "./transactions.js";

export interface ComplianceFilesDeps {
  store: Pick<FileStore, "load" | "change" | "document" | "isSaved" | "list">;
  storage: Pick<DocumentStorage, "put" | "get" | "remove">;
  readTransaction: ReadTransaction;
  logger?: Logger;
}

export interface Upload {
  transactionId: string;
  item: ItemKey;
  fileName: string;
  content: Buffer;
}

const DOCUMENT_STORAGE = "document storage";

/** The id in the form every table and the audit trail use. One that isn't a UUID names nothing. */
function knownId(what: "transaction" | "document" | "signer", id: string): string {
  if (!UUID.test(id)) throw new NotInFile(`${what} ${id} not found`);
  return id.toLowerCase();
}

const actorOf = (rc: RequestContext): Actor => ({
  id: rc.userId,
  role: rc.role,
  requestId: rc.requestId,
  correlationId: rc.correlationId,
  traceId: currentTraceId(),
});

const stampOf = (rc: RequestContext, at: string): Stamp => ({ by: rc.userId, at, newId: randomUUID });

export class ComplianceFiles {
  constructor(private readonly deps: ComplianceFilesDeps) {}

  async load(transactionId: string): Promise<ComplianceFile> {
    return this.deps.store.load(knownId("transaction", transactionId));
  }

  async content(transactionId: string, documentId: string): Promise<{ fileName: string; contentType: string; content: Buffer }> {
    const document = await this.deps.store.document(knownId("transaction", transactionId), knownId("document", documentId));
    if (!document) throw new NotInFile(`document ${documentId} not found`);
    const content = await this.reach(DOCUMENT_STORAGE, () => this.deps.storage.get(document.objectKey));
    return { fileName: document.fileName, contentType: document.contentType, content };
  }

  /**
   * Stores the object before its row, so that no row ever names a missing object. When the row is not added, the
   * object is removed again.
   */
  async upload(rc: RequestContext, upload: Upload): Promise<ComplianceFile> {
    const transactionId = knownId("transaction", upload.transactionId);
    const { content, item } = upload;
    const { fileName, contentType } = checkUpload(upload);
    const facts = await this.transaction(rc, transactionId);

    const id = randomUUID();
    const document: NewDocument = {
      id,
      item,
      fileName,
      contentType,
      sizeBytes: content.length,
      sha256: createHash("sha256").update(content).digest("hex"),
      objectKey: `transactions/${transactionId}/${id}`,
    };
    await this.reach(DOCUMENT_STORAGE, () => this.deps.storage.put(document.objectKey, content, contentType));
    try {
      const { file, changed } = await this.deps.store.change(transactionId, actorOf(rc), (current, at) =>
        decideUpload(current, facts, stampOf(rc, at), document),
      );
      if (!changed) await this.discard(document.objectKey);
      return file;
    } catch (err) {
      if (err instanceof Refused || !(await this.isSaved(transactionId, id))) await this.discard(document.objectKey);
      throw err;
    }
  }

  generate(rc: RequestContext, transactionId: string): Promise<ComplianceFile> {
    return this.change(rc, transactionId, decideGenerate);
  }

  async send(rc: RequestContext, transactionId: string, documentId: string): Promise<ComplianceFile> {
    const id = knownId("document", documentId);
    return this.change(rc, transactionId, (file, facts, stamp) => decideSend(file, facts, stamp, id));
  }

  async sign(rc: RequestContext, transactionId: string, signerId: string): Promise<ComplianceFile> {
    const id = knownId("signer", signerId);
    return this.change(rc, transactionId, (file, facts, stamp) => decideSignature(file, facts, stamp, id));
  }

  async review(rc: RequestContext, transactionId: string, documentId: string, verdict: Verdict): Promise<ComplianceFile> {
    const id = knownId("document", documentId);
    const checked = checkVerdict(verdict);
    return this.change(rc, transactionId, (file, facts, stamp) => decideReview(file, facts, stamp, id, checked));
  }

  approve(rc: RequestContext, transactionId: string): Promise<ComplianceFile> {
    return this.change(rc, transactionId, decideApproval);
  }

  list(state: FileState | undefined, page: number, pageSize: number) {
    return this.deps.store.list(state, page, pageSize);
  }

  private async change(
    rc: RequestContext,
    transactionId: string,
    decide: (file: ComplianceFile, facts: TransactionFacts, stamp: Stamp) => Change | undefined,
  ): Promise<ComplianceFile> {
    const id = knownId("transaction", transactionId);
    const facts = await this.transaction(rc, id);
    const { file } = await this.deps.store.change(id, actorOf(rc), (current, at) => decide(current, facts, stampOf(rc, at)));
    return file;
  }

  private transaction(rc: RequestContext, transactionId: string): Promise<TransactionFacts> {
    return this.reach("transaction-go", () => this.deps.readTransaction(rc, transactionId));
  }

  /** Calls a dependency. When it can't be reached, logs why and throws Unavailable, naming it. */
  private async reach<T>(dependency: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      const answer = dependencyError(dependency, err);
      if (answer !== err) this.deps.logger?.warn({ dependency, cause: String(err) }, "dependency unavailable");
      throw answer;
    }
  }

  /** Whether the row is there after all: a commit can fail to report back and still have happened. */
  private async isSaved(transactionId: string, documentId: string): Promise<boolean> {
    try {
      return await this.deps.store.isSaved(transactionId, documentId);
    } catch (err) {
      // Nobody can tell. Keep the object: one that no row names can't be opened. Name it, so a leftover can be found.
      this.deps.logger?.warn({ object: `transactions/${transactionId}/${documentId}`, cause: String(err) }, "could not tell whether a document was saved");
      return true;
    }
  }

  private async discard(objectKey: string): Promise<void> {
    await this.deps.storage.remove(objectKey).catch((err: unknown) => {
      this.deps.logger?.warn({ object: objectKey, cause: String(err) }, "could not remove an unused object");
    });
  }
}
