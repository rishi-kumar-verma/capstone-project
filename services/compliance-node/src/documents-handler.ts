// The document operations of ComplianceService (ADR-011). Each handler declares exactly the parameters of its IDL
// function: the generated processor counts them.
import { common, compliance } from "@brokerflow/contracts";
import type { Logger } from "@brokerflow/observability";
import { validatePage } from "./audit.js";
import type { ComplianceFiles } from "./compliance-files.js";
import { NotInFile, Refused } from "./domain/changes.js";
import type { ComplianceFile, FileState, ItemKey, ReviewDecision } from "./domain/checklist.js";
import { Invalid, type Problem } from "./domain/input.js";
import { enumName, toThriftFile, toThriftSummary } from "./thrift-mapping.js";
import type { RequestContext } from "./transactions.js";

type UploadDocumentRequest = InstanceType<typeof compliance.UploadDocumentRequest>;
type ReviewDocumentRequest = InstanceType<typeof compliance.ReviewDocumentRequest>;
type FileFilter = InstanceType<typeof compliance.FileFilter>;
type PageRequest = InstanceType<typeof common.PageRequest>;

/** The domain's name for a Thrift enum value, or a problem with the field. */
function known<T extends string>(e: unknown, value: number, problem: Problem): T {
  const name = enumName<T>(e, value);
  if (!name) throw new Invalid([problem]);
  return name;
}

export function documentHandlers(files: ComplianceFiles, logger?: Logger) {
  /** The exceptions the contract declares, for the errors the rules throw. The rest is logged and stays here. */
  const answer = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (err instanceof Refused) throw new common.Conflict({ message: err.message });
      if (err instanceof NotInFile) throw new common.NotFound({ message: err.message });
      if (err instanceof Invalid) {
        throw new common.ValidationError({ message: err.message, fields: err.problems.map((p) => new common.FieldError(p)) });
      }
      if (err instanceof common.NotFound || err instanceof common.Unavailable) throw err; // transaction-go or the storage
      logger?.error({ err: err instanceof Error ? { message: err.message, stack: err.stack } : String(err) }, "document operation failed");
      // Thrift sends only the message.
      throw new Error("internal error", { cause: err });
    }
  };
  const answerFile = (run: () => Promise<ComplianceFile>) => answer(async () => toThriftFile(await run()));

  return {
    getComplianceFile: (_rc: unknown, transactionId: string) => answerFile(() => files.load(transactionId)),

    getDocumentContent: (_rc: unknown, transactionId: string, documentId: string) =>
      answer(async () => new compliance.DocumentContent(await files.content(transactionId, documentId))),

    uploadDocument: (rc: RequestContext, req: UploadDocumentRequest) =>
      answerFile(async () => {
        const { transactionId, fileName, content } = req;
        const item = known<ItemKey>(compliance.ChecklistItemType, req.item, { field: "item", message: "Choose an item on the checklist." });
        return files.upload(rc, { transactionId, item, fileName, content });
      }),

    generateChecklist: (rc: RequestContext, transactionId: string) => answerFile(() => files.generate(rc, transactionId)),

    sendForSignature: (rc: RequestContext, transactionId: string, documentId: string) => answerFile(() => files.send(rc, transactionId, documentId)),

    recordSignature: (rc: RequestContext, transactionId: string, signerId: string) => answerFile(() => files.sign(rc, transactionId, signerId)),

    reviewDocument: (rc: RequestContext, req: ReviewDocumentRequest) =>
      answerFile(async () => {
        const decision = known<ReviewDecision>(compliance.ReviewDecision, req.decision, { field: "decision", message: "Accept or reject." });
        return files.review(rc, req.transactionId, req.documentId, { decision, reason: req.reason ?? undefined });
      }),

    approveFile: (rc: RequestContext, transactionId: string) => answerFile(() => files.approve(rc, transactionId)),

    listFiles: (_rc: unknown, filter: FileFilter | null, request: PageRequest | null) =>
      answer(async () => {
        const page = request?.page ?? 1;
        const pageSize = request?.pageSize ?? 20;
        const problems = validatePage(page, pageSize);
        if (problems.length > 0) throw new Invalid(problems);
        const wanted = filter?.state;
        const state = wanted == null ? undefined : known<FileState>(compliance.FileState, wanted, { field: "filter.state", message: "Unknown state" });
        const { items, total } = await files.list(state, page, pageSize);
        return new compliance.FilePage({ items: items.map(toThriftSummary), page: new common.PageInfo({ page, pageSize, total }) });
      }),
  };
}
