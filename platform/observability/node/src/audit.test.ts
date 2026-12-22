import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { metrics, trace } from "@opentelemetry/api";
import { MeterProvider, MetricReader } from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import { common, compliance, ComplianceService } from "@brokerflow/contracts";
import {
  AuditRelay,
  createPool,
  newEvent,
  OUTBOX_SCHEMA,
  PostgresOutbox,
  recordEvent,
  RejectedError,
  ThriftAuditSender,
  createServiceApp,
  startTelemetry,
  type AuditEventRecord,
  type RelayResult,
  type Telemetry,
} from "./index.js";
import { equalJitter, type StopSignal } from "./audit.js";
import { containersDisabled, startPostgres, type StartedService } from "./testing.js";

const BASE = new Date("2027-01-05T10:00:00.123Z");

function sample(i: number, changes: Partial<AuditEventRecord> = {}): AuditEventRecord {
  return {
    eventId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    occurredAt: new Date(BASE.getTime() + i * 1000),
    source: "partner-python",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "partner.assign",
    resourceType: "transaction",
    resourceId: "t-1",
    outcome: "success",
    details: { task: "Appraisal" },
    requestId: "req-1",
    correlationId: "corr-1",
    traceId: "0af7651916cd43dd8448eb211c80319c",
    ...changes,
  };
}

const quietLogger = () => ({ error: jest.fn(), warn: jest.fn() });

// --- newEvent -----------------------------------------------------------------------------------

describe("newEvent", () => {
  let telemetry: Telemetry | undefined;
  afterEach(async () => {
    await telemetry?.shutdown();
    telemetry = undefined;
  });

  it("completes the change with the caller and the trace", async () => {
    telemetry = await startTelemetry({ exporter: new InMemorySpanExporter(), instrumentations: false });
    const rc = { requestId: "req-9", userId: "u-1", role: "admin", correlationId: "corr-9" };
    const now = new Date("2027-01-05T12:00:00+02:00");
    const fields = { source: "partner-python", action: "partner.assign", resourceType: "transaction", resourceId: "t-1", details: { task: "Appraisal" } };
    const [event, traceId] = trace.getTracer("t").startActiveSpan("s", (span) => {
      const made = newEvent(rc, now, fields);
      span.end();
      return [made, span.spanContext().traceId] as const;
    });
    expect(event.eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(event.occurredAt).toEqual(now);
    expect([event.actorId, event.role, event.outcome]).toEqual(["u-1", "admin", "success"]);
    expect([event.requestId, event.correlationId]).toEqual(["req-9", "corr-9"]);
    expect(event.traceId).toBe(traceId);
  });

  it("works without a caller or a span, and takes the outcome it is given", () => {
    const event = newEvent(undefined, BASE, { source: "s", action: "partner.assign", resourceType: "transaction", resourceId: "t-1", details: {}, outcome: "denied" });
    expect(event.actorId).toBe("unknown");
    expect([event.role, event.requestId, event.correlationId, event.traceId]).toEqual(["", "", "", ""]);
    expect(event.outcome).toBe("denied");
  });
});

// --- the relay, with a fake outbox and sender ---------------------------------------------------

const DOWN = new Error("connect ECONNREFUSED compliance-node unreachable");

class FakeOutbox {
  pending: AuditEventRecord[];
  failed = new Map<string, string>();
  claimErrors: Error[] = [];

  constructor(n: number, bad: number[] = []) {
    this.pending = Array.from({ length: n }, (_, i) => sample(i, { action: bad.includes(i) ? "partner.bad" : "partner.assign" }));
  }

  async claim(limit: number, fn: (events: AuditEventRecord[]) => Promise<RelayResult>): Promise<number> {
    const error = this.claimErrors.shift();
    if (error) throw error;
    const batch = this.pending.slice(0, limit);
    if (batch.length === 0) return 0;
    const result = await fn([...batch]);
    this.pending = this.pending.filter((e) => !result.sent.includes(e.eventId) && !result.failed.has(e.eventId));
    for (const [id, reason] of result.failed) this.failed.set(id, reason);
    return result.sent.length;
  }

  async counts() {
    return { pending: this.pending.length, failed: this.failed.size };
  }
}

/** Stores what it is sent. `script` holds the outcomes of the first calls (undefined: succeed);
 * events whose action is partner.bad are refused as invalid. */
class FakeSender {
  batches: AuditEventRecord[][] = [];
  constructor(private script: (Error | undefined)[] = []) {}

  async send(events: AuditEventRecord[]): Promise<void> {
    if (this.script.length > 0) {
      const error = this.script.shift();
      if (error) throw error;
    }
    if (events.some((e) => e.action === "partner.bad")) throw new RejectedError("action: not allowed");
    this.batches.push(events);
  }
}

/** A stop signal that records each pause and ends the relay after `pauses` of them. */
class StopAfter implements StopSignal {
  waits: number[] = [];
  constructor(private pauses: number) {}
  isSet = () => false;
  async wait(ms: number): Promise<boolean> {
    this.waits.push(ms);
    return this.waits.length >= this.pauses;
  }
}

function relay(outbox: FakeOutbox, sender: FakeSender, options: ConstructorParameters<typeof AuditRelay>[2] = {}) {
  return new AuditRelay(outbox, sender, { jitter: (d) => d, logger: quietLogger(), ...options }); // tests read the pauses exactly
}

/** Reads the metrics on demand, in memory. */
class InMemoryMetricReader extends MetricReader {
  protected async onShutdown(): Promise<void> {}
  protected async onForceFlush(): Promise<void> {}
}

function metricValue(reader: InMemoryMetricReader, name: string) {
  return reader.collect().then(({ resourceMetrics }) => {
    for (const scope of resourceMetrics.scopeMetrics)
      for (const m of scope.metrics) if (m.descriptor.name === name) return m.dataPoints.reduce((sum, p) => sum + (p.value as number), 0);
    return 0;
  });
}

describe("AuditRelay", () => {
  it("once sends batches of at most batchSize", async () => {
    const outbox = new FakeOutbox(5);
    const sender = new FakeSender();
    const r = relay(outbox, sender, { batchSize: 2 });
    expect([await r.once(), await r.once(), await r.once(), await r.once()]).toEqual([2, 2, 1, 0]);
    expect(sender.batches.map((b) => b.length)).toEqual([2, 2, 1]);
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 0 });
  });

  it("once keeps the batch when compliance-node is down", async () => {
    const outbox = new FakeOutbox(3);
    const r = relay(outbox, new FakeSender([DOWN]));
    await expect(r.once()).rejects.toThrow("ECONNREFUSED");
    expect(await outbox.counts()).toEqual({ pending: 3, failed: 0 });
    expect(await r.once()).toBe(3);
  });

  it("sends a rejected batch one by one and fails only the bad event", async () => {
    const outbox = new FakeOutbox(4, [2]);
    const sender = new FakeSender();
    const logger = quietLogger();
    expect(await relay(outbox, sender, { logger }).once()).toBe(3);
    expect(outbox.failed).toEqual(new Map([[sample(2).eventId, "action: not allowed"]]));
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 1 });
    expect(sender.batches.map((b) => b.length)).toEqual([1, 1, 1]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: sample(2).eventId, action: "partner.bad", source: "partner-python", reason: "action: not allowed" }),
      "audit event rejected",
    );
  });

  it("keeps the whole batch when a transport error comes while isolating", async () => {
    // The batch is refused, the first single is sent, the second finds compliance-node gone.
    const outbox = new FakeOutbox(3, [1]);
    const r = relay(outbox, new FakeSender([undefined, undefined, DOWN]));
    await expect(r.once()).rejects.toThrow("ECONNREFUSED");
    expect(await outbox.counts()).toEqual({ pending: 3, failed: 0 });
  });

  it("run backs off one second, doubling to thirty, and counts the errors", async () => {
    const reader = new InMemoryMetricReader();
    const meter = new MeterProvider({ readers: [reader] }).getMeter("test");
    const outbox = new FakeOutbox(1);
    const stop = new StopAfter(7);
    await relay(outbox, new FakeSender(Array(7).fill(DOWN)), { meter }).run(stop);
    expect(stop.waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(await metricValue(reader, "audit_relay_errors")).toBe(7);
  });

  it("run pauses for the interval after a partial batch and drains full ones at once", async () => {
    const outbox = new FakeOutbox(5);
    const sender = new FakeSender();
    const stop = new StopAfter(1);
    await relay(outbox, sender, { batchSize: 2, intervalMs: 500 }).run(stop);
    expect(sender.batches.map((b) => b.length)).toEqual([2, 2, 1]);
    expect(stop.waits).toEqual([500]);
  });

  it("run survives an unexpected error and logs it", async () => {
    const outbox = new FakeOutbox(1);
    outbox.claimErrors = [new Error("unexpected")];
    const logger = quietLogger();
    await relay(outbox, new FakeSender(), { logger }).run(new StopAfter(2));
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 0 });
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ cause: "Error: unexpected" }), expect.stringContaining("audit relay failed"));
  });

  it("the pause after thousands of failures is still the maximum", () => {
    const r = relay(new FakeOutbox(0), new FakeSender());
    expect([6, 7, 1025, 1026, 100_000].map((n) => r.backoff(n))).toEqual([30000, 30000, 30000, 30000, 30000]);
  });

  it("run keeps going past a thousand failures in a row", async () => {
    const stop = new StopAfter(1100);
    await relay(new FakeOutbox(1), new FakeSender(Array(1100).fill(DOWN))).run(stop);
    expect(stop.waits).toHaveLength(1100);
    expect(stop.waits.at(-1)).toBe(30000);
  });

  it("jitter stays between half and all", () => {
    for (let i = 0; i < 200; i++) {
      const pause = equalJitter(10);
      expect(pause).toBeGreaterThanOrEqual(5);
      expect(pause).toBeLessThanOrEqual(10);
    }
  });

  it("start runs the loop and its stop function ends it promptly", async () => {
    const outbox = new FakeOutbox(1);
    const sender = new FakeSender();
    const stop = new AuditRelay(outbox, sender, { intervalMs: 60_000, logger: quietLogger() }).start();
    for (let i = 0; i < 100 && sender.batches.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sender.batches).toHaveLength(1);
    const began = Date.now();
    await stop();
    expect(Date.now() - began).toBeLessThan(2000);
  });

  it("gauges report pending and failed", async () => {
    const reader = new InMemoryMetricReader();
    const meter = new MeterProvider({ readers: [reader] }).getMeter("test");
    const outbox = new FakeOutbox(3, [0]);
    const r = relay(outbox, new FakeSender(), { meter, batchSize: 3 });
    expect([await metricValue(reader, "audit_outbox_pending"), await metricValue(reader, "audit_outbox_failed")]).toEqual([3, 0]);
    await r.once();
    expect([await metricValue(reader, "audit_outbox_pending"), await metricValue(reader, "audit_outbox_failed")]).toEqual([0, 1]);
  });

  it("uses the global meter when none is given", () => {
    expect(metrics.getMeter("brokerflow.audit")).toBeDefined();
    expect(() => relay(new FakeOutbox(0), new FakeSender())).not.toThrow();
  });
});

// --- the sender, against a real HTTP server running the generated processor ---------------------

describe("ThriftAuditSender", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
    server = undefined;
  });

  async function startCompliance() {
    const calls: { rc: common.RequestContext; events: compliance.AuditEvent[] }[] = [];
    const handler = {
      refuse: false,
      calls,
      recordAuditEvents: async (rc: common.RequestContext, events: compliance.AuditEvent[]) => {
        if (handler.refuse)
          throw new common.ValidationError({ message: "invalid events", fields: [new common.FieldError({ field: "action", message: "bad" })] });
        calls.push({ rc, events });
      },
    };
    server = createServiceApp({ processor: new ComplianceService.Processor(handler) }).listen(0);
    await new Promise((resolve) => server!.once("listening", resolve));
    return { handler, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/thrift` };
  }

  it("sends as the service", async () => {
    const { handler, url } = await startCompliance();
    await new ThriftAuditSender(url, "partner-python").send([sample(1), sample(2, { role: "", resourceId: "" })]);
    const { rc, events } = handler.calls[0]!;
    expect([rc.userId, rc.role]).toEqual(["partner-python", "service"]);
    expect(rc.requestId).toBeTruthy();
    const [first, second] = events;
    expect(first?.eventId).toBe(sample(1).eventId);
    expect(first?.occurredAt).toBe("2027-01-05T10:00:01.123Z");
    expect(first?.outcome).toBe(compliance.AuditOutcome.SUCCESS);
    expect(first?.details).toEqual({ task: "Appraisal" });
    expect([first?.role, first?.resourceId, first?.traceId]).toEqual(["coordinator", "t-1", sample(1).traceId]);
    expect([second?.role, second?.resourceId]).toEqual([null, null]);
  });

  it("sends the time without a fraction when it has none, and every outcome", async () => {
    const { handler, url } = await startCompliance();
    await new ThriftAuditSender(url, "s").send([
      sample(1, { occurredAt: new Date("2027-01-05T10:00:01Z"), outcome: "denied" }),
      sample(2, { occurredAt: new Date("2027-01-05T10:00:02.120Z"), outcome: "failure" }),
    ]);
    const events = handler.calls[0]!.events;
    expect(events.map((e) => e.occurredAt)).toEqual(["2027-01-05T10:00:01Z", "2027-01-05T10:00:02.12Z"]);
    expect(events.map((e) => e.outcome)).toEqual([compliance.AuditOutcome.DENIED, compliance.AuditOutcome.FAILURE]);
  });

  it("turns a validation error into a rejection", async () => {
    const { handler, url } = await startCompliance();
    handler.refuse = true;
    const error = await new ThriftAuditSender(url, "partner-python").send([sample(1)]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RejectedError);
    expect((error as RejectedError).reason).toBe("invalid events; action: bad");
    expect((error as RejectedError).message).toBe("audit events rejected: invalid events; action: bad");
  });

  it("reports an unreachable service", async () => {
    await expect(new ThriftAuditSender("http://127.0.0.1:1/thrift", "partner-python", 1000).send([sample(1)])).rejects.toThrow();
  });

  it.each([
    ["details with a number", sample(1, { details: { n: 31337 } as unknown as Record<string, string> }), "details", "31337"],
    ["details with null", sample(1, { details: { note: null } as unknown as Record<string, string> }), "details", "null"],
    ["an unknown outcome", sample(1, { outcome: "zzz-unknown" as never }), "outcome", "zzz-unknown"],
    ["an empty event id", sample(1, { eventId: "" }), "eventId", undefined],
    ["an empty actor id", sample(1, { actorId: "" }), "actorId", undefined],
    ["an empty action", sample(1, { action: "" }), "action", undefined],
    ["an empty resource type", sample(1, { resourceType: "" }), "resourceType", undefined],
  ])("a malformed event (%s) fails alone and does not block the rest", async (_name, bad, field, value) => {
    const { handler, url } = await startCompliance();
    const outbox = new FakeOutbox(0);
    const good = sample(2);
    outbox.pending = [bad, good];
    const sender = new ThriftAuditSender(url, "partner-python");
    expect(await new AuditRelay(outbox, sender, { logger: quietLogger() }).once()).toBe(1);
    expect(handler.calls.flatMap((c) => c.events.map((e) => e.eventId))).toEqual([good.eventId]);
    expect([...outbox.failed.keys()]).toEqual([bad.eventId]);
    const reason = outbox.failed.get(bad.eventId)!;
    expect(reason).toContain(field);
    if (value) expect(reason).not.toContain(value);
  });
});

// --- the outbox, against a real Postgres --------------------------------------------------------

(containersDisabled ? describe.skip : describe)("the outbox against Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let outbox: PostgresOutbox;
  const rc = { userId: "u-coordinator", role: "coordinator", requestId: "req-1", correlationId: "corr-1" };

  beforeAll(async () => {
    postgres = await startPostgres();
  });
  afterAll(() => postgres?.stop());

  /** A schema of its own with the outbox table, found through the connection's search_path. */
  beforeEach(async () => {
    const schema = `audit_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query(`CREATE SCHEMA ${schema}`);
    await admin.end();
    const url = new URL(postgres.url);
    url.searchParams.set("options", `-c search_path=${schema}`);
    pool = createPool(url.toString());
    await pool.query(OUTBOX_SCHEMA);
    outbox = new PostgresOutbox(pool);
  });
  afterEach(() => pool.end());

  async function recordAll(...events: AuditEventRecord[]) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const e of events) await recordEvent(client, e);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  }

  it("records with the caller's transaction and rolls back with it", async () => {
    const client = await pool.connect();
    await client.query("BEGIN");
    await recordEvent(client, newEvent(rc, BASE, { source: "s", action: "partner.assign", resourceType: "transaction", resourceId: "t-1", details: {} }));
    await client.query("ROLLBACK");
    client.release();
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 0 });
  });

  it("records with the caller's transaction and commits with it", async () => {
    await recordAll(sample(1));
    expect(await outbox.counts()).toEqual({ pending: 1, failed: 0 });
  });

  it("a claimed event equals the recorded one", async () => {
    const events = [sample(1), sample(2, { role: "", resourceId: "", requestId: "", correlationId: "", traceId: "", details: {} })];
    await recordAll(...events);
    const claimed: AuditEventRecord[] = [];
    await outbox.claim(10, async (batch) => {
      claimed.push(...batch);
      return { sent: [], failed: new Map() };
    });
    expect(claimed).toEqual(events);
  });

  it("stores empty optional fields as NULL", async () => {
    await recordAll(sample(1, { role: "", resourceId: "", traceId: "" }));
    const { rows } = await pool.query("SELECT role, resource_id, trace_id, details FROM audit_outbox");
    expect(rows).toEqual([{ role: null, resource_id: null, trace_id: null, details: { task: "Appraisal" } }]);
  });

  it("claim sends oldest first and deletes what was sent", async () => {
    await recordAll(sample(3), sample(1), sample(2));
    const seen: string[] = [];
    const send = async (batch: AuditEventRecord[]): Promise<RelayResult> => {
      seen.push(...batch.map((e) => e.eventId));
      return { sent: batch.map((e) => e.eventId), failed: new Map() };
    };
    expect(await outbox.claim(2, send)).toBe(2);
    expect(seen).toEqual([sample(1).eventId, sample(2).eventId]);
    expect(await outbox.counts()).toEqual({ pending: 1, failed: 0 });
    expect(await outbox.claim(2, send)).toBe(1);
    expect(await outbox.claim(2, send)).toBe(0);
  });

  it("an error from the callback changes nothing", async () => {
    await recordAll(sample(1));
    await expect(outbox.claim(10, async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await outbox.counts()).toEqual({ pending: 1, failed: 0 });
  });

  it("two claims at once never share a row", async () => {
    await recordAll(...[0, 1, 2, 3].map((i) => sample(i)));
    let holding!: () => void;
    const held = new Promise<void>((resolve) => (holding = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const first: string[] = [];
    const worker = outbox.claim(2, async (batch) => {
      first.push(...batch.map((e) => e.eventId));
      holding();
      await released;
      return { sent: first, failed: new Map() };
    });
    await held;
    const second: string[] = [];
    await outbox.claim(2, async (batch) => {
      second.push(...batch.map((e) => e.eventId));
      return { sent: second, failed: new Map() };
    });
    release();
    await worker;
    expect([first.length, second.length]).toEqual([2, 2]);
    expect(first.filter((id) => second.includes(id))).toEqual([]);
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 0 });
  });

  it("failed rows stay with their reason and are not claimed again", async () => {
    await recordAll(sample(1), sample(2));
    await outbox.claim(10, async (batch) => ({ sent: [batch[0]!.eventId], failed: new Map([[batch[1]!.eventId, "bad action"]]) }));
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 1 });
    expect(await outbox.claim(10, async () => ({ sent: [], failed: new Map() }))).toBe(0);
    const { rows } = await pool.query("SELECT event_id::text AS id, error, failed_at IS NOT NULL AS failed FROM audit_outbox");
    expect(rows).toEqual([{ id: sample(2).eventId, error: "bad action", failed: true }]);
  });

  it("the relay moves events from the outbox to a sender, end to end", async () => {
    await recordAll(sample(1), sample(2, { action: "partner.bad" }), sample(3));
    const sender = new FakeSender();
    expect(await new AuditRelay(outbox, sender, { logger: quietLogger() }).once()).toBe(2);
    expect(await outbox.counts()).toEqual({ pending: 0, failed: 1 });
  });
});

describe("the outbox without a database", () => {
  it("claim and counts reject when the database cannot be reached", async () => {
    const pool = new pg.Pool({ connectionString: "postgres://nobody:x@127.0.0.1:1/none", connectionTimeoutMillis: 2000 });
    const outbox = new PostgresOutbox(pool);
    await expect(outbox.claim(10, async () => ({ sent: [], failed: new Map() }))).rejects.toThrow();
    await expect(outbox.counts()).rejects.toThrow();
    await pool.end();
  });
});
