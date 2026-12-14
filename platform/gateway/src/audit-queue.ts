import { randomUUID } from "node:crypto";
import { common } from "@brokerflow/contracts";
import type { Logger } from "@brokerflow/observability";
import type { AuditRecord } from "./audit.js";
import type { ServiceClients } from "./clients.js";
import { toThriftAuditEvent } from "./mappers/audit.js";

/** compliance-node refused the events as invalid: sending them again cannot succeed. */
export class AuditRejected extends Error {}

export interface AuditQueueOptions {
  /** Stores a batch; throws AuditRejected when compliance-node refuses it as invalid. */
  send: (events: AuditRecord[]) => Promise<void>;
  logger?: Logger;
  maxQueued?: number;
  batchSize?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** Counts every dropped event (audit_queue_dropped_total). */
  onDrop?: () => void;
}

// An unref'd timer: a pending retry never keeps the process alive.
const sleepUnref = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/**
 * The gateway's own audit events on their way to compliance-node: bounded and in memory, retried with
 * the relay's pauses (1 s doubling to 30 s, with jitter). These are the only audit events that can be
 * lost (ADR-009); every loss is logged at error level with the event and counted.
 */
export class AuditQueue {
  private readonly waiting: AuditRecord[] = [];
  private pumping: Promise<void> | undefined;
  private closed = false;
  private readonly send: AuditQueueOptions["send"];
  private readonly logger?: Logger;
  private readonly maxQueued: number;
  private readonly batchSize: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly onDrop?: () => void;

  constructor(options: AuditQueueOptions) {
    this.send = options.send;
    this.logger = options.logger;
    this.maxQueued = options.maxQueued ?? 1000;
    this.batchSize = options.batchSize ?? 100;
    this.baseDelayMs = options.baseDelayMs ?? 1000;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.sleep = options.sleep ?? sleepUnref;
    this.random = options.random ?? Math.random;
    this.onDrop = options.onDrop;
  }

  push(event: AuditRecord): void {
    if (this.closed) {
      this.drop(event, "gateway shutting down");
      return;
    }
    this.waiting.push(event);
    this.trim();
    this.kick();
  }

  /** Resolves once nothing is waiting or in flight. */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  /** Sends what is waiting for up to timeoutMs, then logs anything left as lost. */
  async close(timeoutMs = 5000): Promise<void> {
    this.closed = true;
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.idle(), new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
    clearTimeout(timer);
    for (const event of this.waiting.splice(0)) this.drop(event, "not sent before shutdown");
  }

  private kick(): void {
    if (this.pumping) return;
    this.pumping = this.pump().finally(() => {
      this.pumping = undefined;
      if (this.waiting.length > 0 && !this.closed) this.kick();
    });
  }

  private async pump(): Promise<void> {
    await Promise.resolve(); // let a burst of pushes fill the first batch
    let failures = 0;
    while (this.waiting.length > 0) {
      const batch = this.waiting.splice(0, this.batchSize);
      try {
        await this.sendIsolating(batch);
        failures = 0;
      } catch (err) {
        this.waiting.unshift(...batch);
        this.trim();
        if (this.closed) return; // close() logs what is left
        failures += 1;
        const delay = this.delay(failures);
        this.logger?.warn({ err, retry_in_ms: Math.round(delay), waiting: this.waiting.length }, "audit events not sent; retrying");
        await this.sleep(delay);
      }
    }
  }

  /**
   * Sends a batch. If compliance-node rejects it, sends its events one by one and drops the rejected
   * ones. Any other failure is thrown, and the whole batch is retried: events already stored are skipped
   * by their id, and a rejected one may be logged twice.
   */
  private async sendIsolating(batch: AuditRecord[]): Promise<void> {
    try {
      await this.send(batch);
      return;
    } catch (err) {
      if (!(err instanceof AuditRejected)) throw err;
    }
    for (const event of batch) {
      try {
        await this.send([event]);
      } catch (err) {
        if (!(err instanceof AuditRejected)) throw err;
        this.drop(event, `rejected by compliance-node: ${err.message}`);
      }
    }
  }

  private trim(): void {
    while (this.waiting.length > this.maxQueued) this.drop(this.waiting.shift()!, "audit queue full");
  }

  private drop(event: AuditRecord, reason: string): void {
    this.logger?.error({ audit_event: event, reason }, "audit event dropped");
    this.onDrop?.();
  }

  private delay(failures: number): number {
    const d = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (failures - 1));
    return d / 2 + this.random() * (d / 2);
  }
}

/** Sends to compliance-node's recordAuditEvents as the gateway; a ValidationError becomes AuditRejected. */
export function complianceSender(clients: ServiceClients): (events: AuditRecord[]) => Promise<void> {
  return async (events) => {
    const rc = new common.RequestContext({ requestId: randomUUID(), userId: "gateway", role: "service" });
    try {
      await clients.compliance.recordAuditEvents(rc, events.map(toThriftAuditEvent));
    } catch (err) {
      if (err instanceof common.ValidationError) {
        throw new AuditRejected([err.message, ...(err.fields ?? []).map((f) => `${f.field}: ${f.message}`)].join("; "));
      }
      throw err;
    }
  };
}
