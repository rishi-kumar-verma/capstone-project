import type pg from "pg";
import { OUTCOME_NAMES, toAuditEvent, whereClause, type AuditEvent, type AuditFilter, type AuditRow } from "./audit.js";

const COLUMNS =
  "event_id, occurred_at, source, actor_id, role, action, resource_type, resource_id, outcome, details, request_id, correlation_id, trace_id";

const INSERT = `INSERT INTO audit_events (${COLUMNS})
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
  ON CONFLICT (event_id) DO NOTHING`;

/** Inserts one event on the caller's connection, so that it can share the transaction of the change it records. */
export async function insertAuditEvent(client: Pick<pg.ClientBase, "query">, e: AuditEvent): Promise<void> {
  await client.query(INSERT, [
    e.eventId,
    e.occurredAt,
    e.source,
    e.actorId,
    e.role ?? null,
    e.action,
    e.resourceType,
    e.resourceId ?? null,
    OUTCOME_NAMES[e.outcome] ?? null,
    e.details ?? {},
    e.requestId ?? null,
    e.correlationId ?? null,
    e.traceId ?? null,
  ]);
}

/** audit_events in Postgres. The migration makes it append-only: this class only inserts and reads. */
export class AuditStore {
  constructor(private readonly pool: pg.Pool) {}

  /** Stores the batch in one transaction. An event_id already stored is skipped, so redelivery is harmless. */
  async record(events: AuditEvent[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const event of events) await insertAuditEvent(client, event);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  /** Newest first: occurred_at, then insertion order. */
  async list(filter: AuditFilter, page: number, pageSize: number): Promise<{ items: AuditEvent[]; total: number }> {
    const where = whereClause(filter);
    const n = where.params.length;
    const [count, rows] = await Promise.all([
      this.pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM audit_events ${where.sql}`, where.params),
      this.pool.query<AuditRow>(
        `SELECT ${COLUMNS} FROM audit_events ${where.sql} ORDER BY occurred_at DESC, id DESC LIMIT $${n + 1} OFFSET $${n + 2}`,
        [...where.params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    return { items: rows.rows.map(toAuditEvent), total: count.rows[0]!.total };
  }
}
