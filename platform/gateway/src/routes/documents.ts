import Router from "@koa/router";
import type { Context } from "koa";
import {
  CHECKLIST_ITEM_TITLES,
  ComplianceFilesQuery,
  DOCUMENT_TYPES,
  FILE_TOO_LARGE,
  MAX_DOCUMENT_BYTES,
  ReviewDocumentRequest,
  UploadDocumentQuery,
  WRONG_FILE_TYPE,
} from "@brokerflow/api-contracts";
import { compliance } from "@brokerflow/contracts";
import { BodyTooLargeError, readBody } from "@brokerflow/observability";
import { audited, type Audit } from "../audit.js";
import type { ServiceClients } from "../clients.js";
import { ApiError, parseOr400 } from "../errors.js";
import { enumValue, toThriftPage } from "../mappers/common.js";
import { toComplianceFileDto, toFilePageDto } from "../mappers/documents.js";
import { requirePermission, transactionResource } from "../middleware/auth.js";
import { requestContext } from "../request-context.js";

type ComplianceFile = InstanceType<typeof compliance.ComplianceFile>;

/** The file's name, percent-encoded in a header: names can be personal, and addresses end up in logs. */
function fileNameOf(ctx: Context): string {
  try {
    return decodeURIComponent(ctx.get("X-File-Name"));
  } catch {
    throw new ApiError(400, "validation_failed", "The file name is invalid", [
      { field: "fileName", message: "Use a file name of 1 to 200 characters." },
    ]);
  }
}

async function readDocument(ctx: Context): Promise<Buffer> {
  try {
    return await readBody(ctx.req, MAX_DOCUMENT_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLargeError) throw new ApiError(413, "file_too_large", FILE_TOO_LARGE);
    throw err;
  }
}

/** A transaction's documents, checklist, signatures and reviews, and the reviewer's list (ADR-011). */
export function documentRoutes(clients: ServiceClients, audit: Audit): Router {
  const router = new Router();
  const canRead = requirePermission("transaction:read", audit, transactionResource);
  const canUpload = requirePermission("document:upload", audit, transactionResource);
  const canManage = requirePermission("checklist:manage", audit, transactionResource);
  const canReview = requirePermission("compliance:review", audit, transactionResource);

  /** Runs a change and answers with the whole file. compliance-node records what it did; a failure is recorded here. */
  const change = (ctx: Context, action: string, details: Record<string, string>, run: (transactionId: string) => Promise<ComplianceFile>) => {
    const id = (ctx.params as { id: string }).id;
    return audited(ctx, audit, { action, resourceType: "transaction", resourceId: id, details }, async () => {
      ctx.body = toComplianceFileDto(await run(id));
    });
  };

  // compliance-node answers reads for any transaction. Loading the transaction first applies the caller's scope.
  router.get("/transactions/:id/documents", canRead, async (ctx) => {
    const rc = requestContext(ctx);
    await clients.transaction.getTransaction(rc, ctx.params.id!);
    ctx.body = toComplianceFileDto(await clients.compliance.getComplianceFile(rc, ctx.params.id!));
  });

  router.get("/transactions/:id/documents/:documentId/content", canRead, async (ctx) => {
    const { id, documentId } = ctx.params as { id: string; documentId: string };
    const rc = requestContext(ctx);
    await clients.transaction.getTransaction(rc, id);
    const { fileName, contentType, content } = await clients.compliance.getDocumentContent(rc, id, documentId);
    ctx.set({ "Content-Type": contentType, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" });
    // Left to itself, the library puts é or ü straight into the header, and Node sends those bytes garbled. With an ASCII
    // fallback the real name goes into filename*, which every browser prefers.
    ctx.attachment(fileName, { type: "inline", fallback: fileName.replace(/[^\x20-\x7e]/g, "?") });
    ctx.body = content;
  });

  // The body is the file itself. Everything that can be refused without it is checked before it is read.
  router.post("/transactions/:id/documents", canUpload, async (ctx) => {
    const item = UploadDocumentQuery.safeParse(ctx.query).data?.item;
    await change(ctx, "document.upload", item ? { item: CHECKLIST_ITEM_TITLES[item] } : {}, async (transactionId) => {
      if (!ctx.is([...DOCUMENT_TYPES])) throw new ApiError(415, "unsupported_media_type", WRONG_FILE_TYPE);
      const query = parseOr400(UploadDocumentQuery, ctx.query, "Query is invalid");
      const fileName = fileNameOf(ctx);
      const content = await readDocument(ctx);
      const req = new compliance.UploadDocumentRequest({
        transactionId,
        item: enumValue(compliance.ChecklistItemType, query.item),
        fileName,
        content,
      });
      return clients.compliance.uploadDocument(requestContext(ctx), req);
    });
  });

  router.post("/transactions/:id/checklist", canManage, (ctx) =>
    change(ctx, "checklist.generate", {}, (id) => clients.compliance.generateChecklist(requestContext(ctx), id)),
  );

  router.post("/transactions/:id/documents/:documentId/signatures", canManage, (ctx) => {
    const documentId = ctx.params.documentId!;
    return change(ctx, "signature.request", { documentId }, (id) => clients.compliance.sendForSignature(requestContext(ctx), id, documentId));
  });

  router.post("/transactions/:id/signers/:signerId/sign", canManage, (ctx) => {
    const signerId = ctx.params.signerId!;
    return change(ctx, "signature.record", { signerId }, (id) => clients.compliance.recordSignature(requestContext(ctx), id, signerId));
  });

  router.post("/transactions/:id/documents/:documentId/review", canReview, (ctx) => {
    const documentId = ctx.params.documentId!;
    const rejecting = (ctx.request.body as { decision?: unknown } | undefined)?.decision === "rejected";
    return change(ctx, rejecting ? "document.reject" : "document.accept", { documentId }, async (transactionId) => {
      const body = parseOr400(ReviewDocumentRequest, ctx.request.body ?? {});
      const req = new compliance.ReviewDocumentRequest({
        transactionId,
        documentId,
        decision: enumValue(compliance.ReviewDecision, body.decision),
        reason: body.decision === "rejected" ? body.reason : undefined,
      });
      return clients.compliance.reviewDocument(requestContext(ctx), req);
    });
  });

  router.post("/transactions/:id/checklist/approve", canReview, (ctx) =>
    change(ctx, "checklist.approve", {}, (id) => clients.compliance.approveFile(requestContext(ctx), id)),
  );

  router.get("/compliance/files", requirePermission("compliance:review", audit), async (ctx) => {
    const query = parseOr400(ComplianceFilesQuery, ctx.query, "Query is invalid");
    const filter = new compliance.FileFilter({ state: query.state && enumValue(compliance.FileState, query.state) });
    ctx.body = toFilePageDto(await clients.compliance.listFiles(requestContext(ctx), filter, toThriftPage(query)));
  });

  return router;
}
