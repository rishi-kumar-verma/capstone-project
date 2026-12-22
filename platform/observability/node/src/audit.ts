// Records what users and services do (ADR-009). A service writes each event to its own audit_outbox table in the
// same database transaction as the change it describes (recordEvent); an AuditRelay hands the events to
// compliance-node, which keeps the append-only trail. Same behaviour as the Python and Go kits' audit modules.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { metrics, trace, type Meter } from "@opentelemetry/api";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import { createLogger, currentTraceId, type Logger } from "./log.js";
import { callThrift } from "./thrift-client.js";

/**
 * Creates the outbox. Each service puts the same statements in its own migrations; the kit's tests create the table
 * from here. Statement for statement the Python kit's OUTBOX_SCHEMA and the Go kit's audit.OutboxSchema.
 */
export const OUTBOX_SCHEMA = `CREATE TABLE audit_outbox (
    event_id       uuid PRIMARY KEY,
    occurred_at    timestamptz NOT NULL,
    source         text        NOT NULL,
    actor_id       text        NOT NULL,
    role           text,
    action         text        NOT NULL,
    resource_type  text        NOT NULL,
    resource_id    text,
    outcome        text        NOT NULL,
    details        jsonb       NOT NULL DEFAULT '{}',
    request_id     text,
    correlation_id text,
    trace_id       text,
    failed_at      timestamptz,
    error          text
);
CREATE INDEX audit_outbox_unsent ON audit_outbox (occurred_at) WHERE failed_at IS NULL;`;

export type AuditOutcomeName = "success" | "denied" | "failure";

const OUTCOMES: Record<AuditOutcomeName, compliance.AuditOutcome> = {
  success: compliance.AuditOutcome.SUCCESS,
  denied: compliance.AuditOutcome.DENIED,
  failure: compliance.AuditOutcome.FAILURE,
};

/**
 * One audit event. action is "<resource>.<verb>", e.g. "partner.assign". Events about a transaction use resourceType
 * "transaction" and the transaction's id, so its Activity lists them all. An empty string stands for "not set".
 */
export interface AuditEventRecord {
  eventId: string;
  occurredAt: Date;
  source: string;
  actorId: string;
  role: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: AuditOutcomeName;
  details: Record<string, string>;
  requestId: string;
  correlationId: string;
  traceId: string;
}

/** Completes an event for a change made at `now` on behalf of the caller in `rc`: a fresh id, the actor and role, the
 * request and correlation ids, and the trace id of the current span. Empty string = not set. */
export function newEvent(
  rc: { userId?: string; role?: string; requestId?: string; correlationId?: string } | undefined,
  now: Date,
  fields: { source: string; action: string; resourceType: string; resourceId: string; details: Record<string, string>; outcome?: AuditOutcomeName },
): AuditEventRecord {
  return {
    eventId: randomUUID(),
    occurredAt: now,
    source: fields.source,
    actorId: rc?.userId || "unknown",
    role: rc?.role || "",
    action: fields.action,
    resourceType: fields.resourceType,
    resourceId: fields.resourceId,
    outcome: fields.outcome ?? "success",
    details: fields.details,
    requestId: rc?.requestId || "",
    correlationId: rc?.correlationId || "",
    traceId: currentTraceId() ?? "",
  };
}

/** Adds the event to the outbox through the client's transaction, so it commits or rolls back with the change it
 * describes. Empty strings are stored as NULL. */
export async function recordEvent(client: pg.ClientBase, event: AuditEventRecord): Promise<void> {
  await client.query(
    `INSERT INTO audit_outbox
      (event_id, occurred_at, source, actor_id, role, action, resource_type, resource_id, outcome,
       details, request_id, correlation_id, trace_id)
     VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7, NULLIF($8, ''), $9, $10, NULLIF($11, ''),
             NULLIF($12, ''), NULLIF($13, ''))`,
    [
      event.eventId,
      event.occurredAt,
      event.source,
      event.actorId,
      event.role,
      event.action,
      event.resourceType,
      event.resourceId,
      event.outcome,
      JSON.stringify(event.details),
      event.requestId,
      event.correlationId,
      event.traceId,
    ],
  );
}

/** compliance-node refused the events as invalid: sending them again cannot succeed. */
export class RejectedError extends Error {
  constructor(readonly reason: string) {
    super(`audit events rejected: ${reason}`);
    this.name = "RejectedError";
  }
}

/** What became of a claimed batch: sent events leave the outbox; failed events (event id to reason) stay, marked
 * failed, and are never sent again. */
export interface RelayResult {
  sent: string[];
  failed: Map<string, string>;
}

interface OutboxRow {
  event_id: string;
  occurred_at: Date;
  source: string;
  actor_id: string;
  role: string;
  action: string;
  resource_type: string;
  resource_id: string;
  outcome: AuditOutcomeName;
  details: Record<string, string>;
  request_id: string;
  correlation_id: string;
  trace_id: string;
}

/**
 * The audit_outbox table in the service's own database. The pool must give up connecting after 2 s
 * (`connectionTimeoutMillis: 2000`), so a database that is down fails a round instead of hanging it: set it where the
 * pool is created.
 */
export class PostgresOutbox {
  constructor(private readonly pool: pg.Pool) {}

  /**
   * Locks up to `limit` unsent events, oldest first, hands them to `fn` and applies its result, all in one
   * transaction. The rows stay locked while `fn` runs and other relays skip them (SKIP LOCKED), so no two relays send
   * the same event. An error from `fn` rolls everything back. Returns how many events were sent.
   */
  async claim(limit: number, fn: (events: AuditEventRecord[]) => Promise<RelayResult>): Promise<number> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<OutboxRow>(
        `SELECT event_id::text, occurred_at, source, actor_id, coalesce(role, '') AS role, action,
                resource_type, coalesce(resource_id, '') AS resource_id, outcome, details,
                coalesce(request_id, '') AS request_id, coalesce(correlation_id, '') AS correlation_id,
                coalesce(trace_id, '') AS trace_id
         FROM audit_outbox WHERE failed_at IS NULL
         ORDER BY occurred_at, event_id LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      if (rows.length === 0) {
        await client.query("COMMIT");
        return 0;
      }
      const result = await fn(
        rows.map((r) => ({
          eventId: r.event_id,
          occurredAt: r.occurred_at,
          source: r.source,
          actorId: r.actor_id,
          role: r.role,
          action: r.action,
          resourceType: r.resource_type,
          resourceId: r.resource_id,
          outcome: r.outcome,
          details: r.details,
          requestId: r.request_id,
          correlationId: r.correlation_id,
          traceId: r.trace_id,
        })),
      );
      if (result.sent.length > 0) await client.query("DELETE FROM audit_outbox WHERE event_id = ANY($1::uuid[])", [result.sent]);
      for (const [eventId, reason] of result.failed) {
        await client.query("UPDATE audit_outbox SET failed_at = now(), error = $1 WHERE event_id = $2", [reason, eventId]);
      }
      await client.query("COMMIT");
      return result.sent.length;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {
        broken = true; // the connection is gone: the pool must not reuse it
      });
      throw err;
    } finally {
      client.release(broken);
    }
  }

  /** The events waiting to be sent and those compliance-node rejected. */
  async counts(): Promise<{ pending: number; failed: number }> {
    const { rows } = await this.pool.query<{ pending: string; failed: string }>(
      `SELECT count(*) FILTER (WHERE failed_at IS NULL) AS pending,
              count(*) FILTER (WHERE failed_at IS NOT NULL) AS failed
       FROM audit_outbox`,
    );
    return { pending: Number(rows[0]!.pending), failed: Number(rows[0]!.failed) };
  }
}

/** Sends events to compliance-node's recordAuditEvents. */
export class ThriftAuditSender {
  constructor(
    private readonly url: string,
    private readonly source: string, // the calling service, sent as the RequestContext user
    private readonly timeoutMs = 5000,
  ) {}

  /** A ValidationError from compliance-node, or an event it would refuse, becomes a RejectedError. */
  async send(events: AuditEventRecord[]): Promise<void> {
    const rc = new common.RequestContext({ requestId: randomUUID(), userId: this.source, role: "service" });
    const wire = events.map(toThrift);
    type Client = InstanceType<typeof ComplianceService.Client>;
    try {
      await callThrift(ComplianceService, this.url, (c: Client) => c.recordAuditEvents(rc, wire), { timeoutMs: this.timeoutMs });
    } catch (err) {
      if (err instanceof common.ValidationError) {
        throw new RejectedError([err.message, ...(err.fields ?? []).map((f) => `${f.field}: ${f.message}`)].join("; "));
      }
      throw err;
    }
  }
}

// Refused here as compliance-node would refuse it, so the relay fails this event alone. The reasons name the field,
// never the value: audit details may hold anything.
function toThrift(event: AuditEventRecord): compliance.AuditEvent {
  for (const field of ["eventId", "actorId", "action", "resourceType"] as const) {
    if (!event[field]) throw new RejectedError(`${field}: must not be empty`);
  }
  if (!(event.outcome in OUTCOMES)) throw new RejectedError("outcome: not one of success, denied, failure");
  if (!Object.values(event.details).every((v) => typeof v === "string")) throw new RejectedError("details: every key and value must be a string");
  // RFC 3339 in UTC with the shortest fraction, as the Go and Python kits send it.
  const occurredAt = event.occurredAt.toISOString().replace(/\.?0+Z$/, "Z");
  return new compliance.AuditEvent({
    eventId: event.eventId,
    occurredAt,
    source: event.source,
    actorId: event.actorId,
    role: event.role || undefined,
    action: event.action,
    resourceType: event.resourceType,
    resourceId: event.resourceId || undefined,
    outcome: OUTCOMES[event.outcome],
    details: event.details,
    requestId: event.requestId || undefined,
    correlationId: event.correlationId || undefined,
    traceId: event.traceId || undefined,
  });
}

/** Spreads the retries of several replicas: a random pause between d/2 and d. */
export function equalJitter(d: number): number {
  return d / 2 + Math.random() * (d / 2);
}

/** What the relay loop waits on between rounds: wait resolves true when the loop must end. */
export interface StopSignal {
  isSet(): boolean;
  wait(ms: number): Promise<boolean>;
}

export interface AuditRelayOptions {
  /** The pause after a partial batch and the first pause after a failure. Default 1000. */
  intervalMs?: number;
  /** The longest pause after failures in a row. Default 30000. */
  maxBackoffMs?: number;
  /** Events per round. Default 100. */
  batchSize?: number;
  /** For the failure counter and the gauges; defaults to the global meter provider's. */
  meter?: Meter;
  logger?: Pick<Logger, "error" | "warn">;
  /** The pause randomiser; tests replace it to read the pauses exactly. */
  jitter?: (d: number) => number;
}

/**
 * Moves events from the outbox to compliance-node (ADR-009). Delivery is at least once; compliance-node stores each
 * event id once.
 */
export class AuditRelay {
  private readonly intervalMs: number;
  private readonly maxBackoffMs: number;
  private readonly batchSize: number;
  private readonly jitter: (d: number) => number;
  private readonly logger: Pick<Logger, "error" | "warn">;
  private readonly errors: { add(value: number): void };

  constructor(
    private readonly outbox: Pick<PostgresOutbox, "claim" | "counts">,
    private readonly sender: Pick<ThriftAuditSender, "send">,
    options: AuditRelayOptions = {},
  ) {
    this.intervalMs = options.intervalMs ?? 1000;
    this.maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.batchSize = options.batchSize ?? 100;
    this.jitter = options.jitter ?? equalJitter;
    this.logger = options.logger ?? createLogger("audit-relay", process.env.SERVICE_VERSION ?? "dev");
    const meter = options.meter ?? metrics.getMeter("brokerflow.audit");
    this.errors = meter.createCounter("audit_relay_errors", { description: "Failed attempts to hand audit events to compliance-node." });
    meter
      .createObservableGauge("audit_outbox_pending", { description: "Audit events waiting in the outbox." })
      .addCallback(async (result) => result.observe((await outbox.counts()).pending));
    meter
      .createObservableGauge("audit_outbox_failed", { description: "Audit events compliance-node rejected; see the outbox's error column." })
      .addCallback(async (result) => result.observe((await outbox.counts()).failed));
  }

  /**
   * Relays until `stop` is set. A full batch is followed at once by the next one. An error in one round is logged and
   * counted, never ends the loop.
   */
  async run(stop: StopSignal): Promise<void> {
    let failures = 0;
    while (!stop.isSet()) {
      let wait = this.intervalMs;
      try {
        const sent = await this.once();
        failures = 0;
        if (sent === this.batchSize) continue;
      } catch (err) {
        failures += 1;
        this.errors.add(1);
        wait = this.backoff(failures);
        this.logger.warn({ cause: String(err) }, `audit relay failed, retry in ${(wait / 1000).toFixed(1)}s`);
      }
      if (await stop.wait(wait)) return;
    }
  }

  /** Starts the loop; the returned function stops it and resolves when the current round ends. */
  start(): () => Promise<void> {
    const controller = new AbortController();
    const stop: StopSignal = {
      isSet: () => controller.signal.aborted,
      wait: (ms) =>
        new Promise((resolve) => {
          if (controller.signal.aborted) return resolve(true);
          const timer = setTimeout(() => resolve(false), ms);
          timer.unref();
          controller.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve(true);
            },
            { once: true },
          );
        }),
    };
    const done = this.run(stop);
    return async () => {
      controller.abort();
      await done;
    };
  }

  /**
   * Relays one batch. If compliance-node rejects it, the events are sent one by one: rejected ones are marked failed
   * and logged, the rest are stored. Any other error leaves the batch as it was.
   */
  once(): Promise<number> {
    return this.outbox.claim(this.batchSize, (events) => this.relay(events));
  }

  private relay(events: AuditEventRecord[]): Promise<RelayResult> {
    return trace.getTracer("brokerflow.audit").startActiveSpan("audit relay", { attributes: { "audit.events": events.length } }, async (span) => {
      try {
        try {
          await this.sender.send(events);
          return { sent: events.map((e) => e.eventId), failed: new Map<string, string>() };
        } catch (err) {
          if (!(err instanceof RejectedError)) throw err;
        }
        const result: RelayResult = { sent: [], failed: new Map() };
        for (const event of events) {
          try {
            await this.sender.send([event]);
            result.sent.push(event.eventId);
          } catch (err) {
            // Any other error means compliance-node went away: it propagates and the whole batch stays for later.
            if (!(err instanceof RejectedError)) throw err;
            result.failed.set(event.eventId, err.reason);
            this.logger.error({ eventId: event.eventId, action: event.action, source: event.source, reason: err.reason }, "audit event rejected");
          }
        }
        return result;
      } finally {
        span.end();
      }
    });
  }

  /** The pause after `failures` in a row: the interval, doubling each time, up to the maximum, with jitter. */
  backoff(failures: number): number {
    // Stops doubling at the maximum, so a long outage never overflows.
    let pause = this.intervalMs;
    for (let i = 1; i < failures && pause < this.maxBackoffMs; i++) pause *= 2;
    return this.jitter(Math.min(pause, this.maxBackoffMs));
  }
}
