// A transaction's file in Postgres: documents, checklist, signatures and reviews (ADR-011).
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { compliance } from "@brokerflow/contracts";
import { insertAuditEvent } from "./audit-store.js";
import { applyChange, describeChange, type Change } from "./domain/changes.js";
import {
  summarize,
  type Checklist,
  type ComplianceFile,
  type DocumentVersion,
  type FileState,
  type ItemKey,
  type ReviewDecision,
  type SignerRole,
} from "./domain/checklist.js";

/** Who asked for a change, for the audit trail. */
export interface Actor {
  id: string;
  role?: string;
  requestId?: string;
  correlationId?: string;
  traceId?: string;
}

/** A row of the reviewer's list. */
export interface FileSummary {
  transactionId: string;
  address: string;
  /** YYYY-MM-DD */
  closingDate: string;
  state: FileState;
  readyItems: number;
  acceptedItems: number;
}

export interface StoredDocument {
  fileName: string;
  contentType: string;
  objectKey: string;
}

interface DocumentRow {
  id: string;
  item: ItemKey;
  version: number;
  file_name: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  object_key: string;
  uploaded_by: string;
  uploaded_at: Date;
  sent_at: Date | null;
  decision: ReviewDecision | null;
  reason: string | null;
  reviewer_id: string | null;
  decided_at: Date | null;
}

interface SignerRow {
  document_id: string;
  id: string;
  role: SignerRole;
  name: string;
  signed_at: Date | null;
  recorded_by: string | null;
}

interface ChecklistRow {
  generated_by: string;
  generated_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
}

interface SummaryRow {
  transaction_id: string;
  address: string;
  closing_date: string;
  state: FileState;
  ready_items: number;
  accepted_items: number;
}

/** Every version with the time it was sent for signature and the last decision recorded on it (by seq, not by clock). */
const DOCUMENTS = `
  SELECT d.id, d.item, d.version, d.file_name, d.content_type, d.size_bytes, d.sha256, d.object_key, d.uploaded_by, d.uploaded_at,
         e.sent_at, r.decision, r.reason, r.reviewer_id, r.decided_at
  FROM documents d
  LEFT JOIN envelopes e ON e.document_id = d.id
  LEFT JOIN LATERAL (
    SELECT decision, reason, reviewer_id, decided_at FROM reviews WHERE document_id = d.id ORDER BY seq DESC LIMIT 1
  ) r ON true
  WHERE d.transaction_id = $1
  ORDER BY d.item, d.version DESC`;

const SIGNERS = `
  SELECT e.document_id, s.id, s.role, s.name, s.signed_at, s.recorded_by
  FROM signers s
  JOIN envelopes e ON e.id = s.envelope_id
  JOIN documents d ON d.id = e.document_id
  WHERE d.transaction_id = $1
  ORDER BY e.id, s.position`;

const CHECKLIST = "SELECT generated_by, generated_at, approved_by, approved_at FROM checklists WHERE transaction_id = $1";

const iso = (date: Date | null) => date?.toISOString();

function toVersion(row: DocumentRow, signers: SignerRow[]): DocumentVersion {
  return {
    id: row.id,
    item: row.item,
    version: row.version,
    fileName: row.file_name,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    objectKey: row.object_key,
    uploadedBy: row.uploaded_by,
    uploadedAt: row.uploaded_at.toISOString(),
    sentAt: iso(row.sent_at),
    signers: signers
      .filter((s) => s.document_id === row.id)
      .map((s) => ({ id: s.id, role: s.role, name: s.name, signedAt: iso(s.signed_at), recordedBy: s.recorded_by ?? undefined })),
    review: row.decision
      ? { decision: row.decision, reason: row.reason ?? undefined, reviewerId: row.reviewer_id!, decidedAt: row.decided_at!.toISOString() }
      : undefined,
  };
}

const toChecklist = (row: ChecklistRow): Checklist => ({
  generatedBy: row.generated_by,
  generatedAt: row.generated_at.toISOString(),
  approvedBy: row.approved_by ?? undefined,
  approvedAt: iso(row.approved_at),
});

async function readFile(client: pg.ClientBase, transactionId: string): Promise<ComplianceFile> {
  const documents = await client.query<DocumentRow>(DOCUMENTS, [transactionId]);
  const signers = await client.query<SignerRow>(SIGNERS, [transactionId]);
  const checklist = await client.query<ChecklistRow>(CHECKLIST, [transactionId]);
  return {
    transactionId,
    versions: documents.rows.map((row) => toVersion(row, signers.rows)),
    checklist: checklist.rows[0] && toChecklist(checklist.rows[0]),
  };
}

/** Writes one change to its own table. Generating also writes the checklist's row. */
async function writeChange(client: pg.ClientBase, file: ComplianceFile, change: Change): Promise<void> {
  const { transactionId } = file;
  switch (change.kind) {
    case "upload": {
      const d = change.document;
      await client.query(
        `INSERT INTO documents
           (id, transaction_id, item, version, file_name, content_type, size_bytes, sha256, object_key, uploaded_by, uploaded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [d.id, transactionId, d.item, d.version, d.fileName, d.contentType, d.sizeBytes, d.sha256, d.objectKey, d.uploadedBy, d.uploadedAt],
      );
      return;
    }
    case "generate": {
      const { state, readyItems, acceptedItems } = summarize(file);
      const { generatedBy, generatedAt } = change.checklist;
      await client.query(
        `INSERT INTO checklists
           (transaction_id, address, closing_date, generated_by, generated_at, state, ready_items, accepted_items)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [transactionId, change.address, change.closingDate, generatedBy, generatedAt, state, readyItems, acceptedItems],
      );
      return;
    }
    case "send":
      await client.query("INSERT INTO envelopes (id, document_id, sent_by, sent_at) VALUES ($1, $2, $3, $4)", [
        change.envelopeId,
        change.documentId,
        change.sentBy,
        change.sentAt,
      ]);
      for (const [position, signer] of change.signers.entries()) {
        await client.query("INSERT INTO signers (id, envelope_id, position, role, name) VALUES ($1, $2, $3, $4, $5)", [
          signer.id,
          change.envelopeId,
          position,
          signer.role,
          signer.name,
        ]);
      }
      return;
    case "sign":
      await client.query("UPDATE signers SET signed_at = $2, recorded_by = $3 WHERE id = $1", [change.signerId, change.signedAt, change.recordedBy]);
      return;
    case "review": {
      const { decision, reason, reviewerId, decidedAt } = change.review;
      await client.query("INSERT INTO reviews (id, document_id, decision, reason, reviewer_id, decided_at) VALUES ($1, $2, $3, $4, $5, $6)", [
        change.reviewId,
        change.documentId,
        decision,
        reason ?? null,
        reviewerId,
        decidedAt,
      ]);
      return;
    }
    case "approve":
      return; // Only the checklist's own row changes: see writeSummary.
  }
}

/** Brings the checklist's stored state and counts up to date. Does nothing before the checklist exists. */
async function writeSummary(client: pg.ClientBase, file: ComplianceFile): Promise<void> {
  const { state, readyItems, acceptedItems } = summarize(file);
  await client.query(
    `UPDATE checklists SET state = $2, ready_items = $3, accepted_items = $4, approved_by = $5, approved_at = $6 WHERE transaction_id = $1`,
    [file.transactionId, state, readyItems, acceptedItems, file.checklist?.approvedBy ?? null, file.checklist?.approvedAt ?? null],
  );
}

/** One lock per transaction id: changes to one file run one after the other. */
const LOCK = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";

export class FileStore {
  constructor(private readonly pool: pg.Pool) {}

  /** The file as it stands, read from one snapshot. */
  load(transactionId: string): Promise<ComplianceFile> {
    return this.inTransaction("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", (client) => readFile(client, transactionId));
  }

  /**
   * Runs one change. It takes a lock on the transaction's id first, so changes to one file run one after the other,
   * even before the file has a row. Then it reads the file, asks decide what to do, and writes the change, the
   * checklist's counts and the audit event together. When decide answers undefined or throws, nothing is written.
   */
  change(
    transactionId: string,
    actor: Actor,
    decide: (file: ComplianceFile, at: string) => Change | undefined,
  ): Promise<{ file: ComplianceFile; changed: boolean }> {
    return this.inTransaction("BEGIN", async (client) => {
      await client.query(LOCK, [transactionId]);
      // The database's clock, read after the lock: one clock for every copy of the service.
      const clock = await client.query<{ at: Date }>("SELECT clock_timestamp() AS at");
      const at = clock.rows[0]!.at.toISOString();

      const file = await readFile(client, transactionId);
      const change = decide(file, at);
      if (!change) return { file, changed: false };

      const next = applyChange(file, change);
      await writeChange(client, next, change);
      await writeSummary(client, next);
      const { action, details } = describeChange(next, change);
      await insertAuditEvent(
        client,
        new compliance.AuditEvent({
          eventId: randomUUID(),
          occurredAt: at,
          source: "compliance-node",
          actorId: actor.id,
          role: actor.role,
          action,
          resourceType: "transaction",
          resourceId: transactionId,
          outcome: compliance.AuditOutcome.SUCCESS,
          details,
          requestId: actor.requestId,
          correlationId: actor.correlationId,
          traceId: actor.traceId,
        }),
      );
      return { file: next, changed: true };
    });
  }

  /** Where one version's bytes are, if the transaction has that document. */
  async document(transactionId: string, documentId: string): Promise<StoredDocument | undefined> {
    const { rows } = await this.pool.query<{ file_name: string; content_type: string; object_key: string }>(
      "SELECT file_name, content_type, object_key FROM documents WHERE id = $1 AND transaction_id = $2",
      [documentId, transactionId],
    );
    const row = rows[0];
    return row && { fileName: row.file_name, contentType: row.content_type, objectKey: row.object_key };
  }

  /**
   * Whether the document's row exists, once every change to its transaction that is still ending has ended. A COMMIT
   * whose answer was lost may still be running in Postgres; looking without the lock could see no row for one that
   * appears a moment later. Waits at most 5 seconds for the lock, then throws.
   */
  async isSaved(transactionId: string, documentId: string): Promise<boolean> {
    return this.inTransaction("BEGIN", async (client) => {
      await client.query("SET LOCAL lock_timeout = '5s'");
      await client.query(LOCK, [transactionId]);
      const { rowCount } = await client.query("SELECT 1 FROM documents WHERE id = $1 AND transaction_id = $2", [documentId, transactionId]);
      return rowCount === 1;
    });
  }

  /** Generated checklists, soonest closing date first. */
  async list(state: FileState | undefined, page: number, pageSize: number): Promise<{ items: FileSummary[]; total: number }> {
    const where = state ? "WHERE state = $1" : "";
    const params = state ? [state] : [];
    const n = params.length;
    const [count, rows] = await Promise.all([
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM checklists ${where}`, params),
      this.pool.query<SummaryRow>(
        `SELECT transaction_id, address, closing_date::text AS closing_date, state, ready_items, accepted_items
         FROM checklists ${where} ORDER BY closing_date, transaction_id LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    const items = rows.rows.map((r) => ({
      transactionId: r.transaction_id,
      address: r.address,
      closingDate: r.closing_date,
      state: r.state,
      readyItems: r.ready_items,
      acceptedItems: r.accepted_items,
    }));
    return { items, total: count.rows[0]!.total };
  }

  private async inTransaction<T>(begin: string, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query(begin);
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined); // the first error is the one to report
      throw err;
    } finally {
      client.release();
    }
  }
}
