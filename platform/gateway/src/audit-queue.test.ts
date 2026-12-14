import { describe, expect, it, jest } from "@jest/globals";
import { common, compliance } from "@brokerflow/contracts";
import { ThriftCallError, type Logger } from "@brokerflow/observability";
import type { AuditRecord } from "./audit.js";
import { AuditQueue, AuditRejected, complianceSender, type AuditQueueOptions } from "./audit-queue.js";
import type { ServiceClients } from "./clients.js";

// A local fake: test-helpers imports the whole app, which is rewired only in Step 7.
function fakeCompliance() {
  const recordAuditEvents = jest.fn<ServiceClients["compliance"]["recordAuditEvents"]>(async () => undefined);
  const clients = { compliance: { recordAuditEvents, listAuditEvents: jest.fn() } } as unknown as ServiceClients;
  return { clients, recordAuditEvents };
}

let n = 0;
const record = (over: Partial<AuditRecord> = {}): AuditRecord => ({
  eventId: `e-${++n}`,
  occurredAt: "2027-01-05T10:00:00.000Z",
  source: "gateway",
  actorId: "u-finance",
  role: "finance",
  action: "transaction.create",
  resourceType: "transaction",
  outcome: "denied",
  ...over,
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(send: AuditQueueOptions["send"], over: Partial<AuditQueueOptions> = {}) {
  const logger = { warn: jest.fn(), error: jest.fn() };
  const sleeps: number[] = [];
  let drops = 0;
  const queue = new AuditQueue({
    send,
    logger: logger as unknown as Logger,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 1,
    onDrop: () => void drops++,
    ...over,
  });
  return { queue, logger, sleeps, drops: () => drops };
}

describe("AuditQueue", () => {
  it("sends a burst in batches of at most 100", async () => {
    const sizes: number[] = [];
    const { queue } = setup(async (events) => void sizes.push(events.length));
    for (let i = 0; i < 250; i++) queue.push(record());
    await queue.idle();
    expect(sizes).toEqual([100, 100, 50]);
  });

  it("retries with growing pauses until compliance-node answers", async () => {
    const sent: AuditRecord[][] = [];
    let failures = 2;
    const { queue, sleeps, logger } = setup(async (events) => {
      if (failures-- > 0) throw new Error("ECONNREFUSED");
      sent.push(events);
    });
    queue.push(record());
    await queue.idle();
    expect(sleeps).toEqual([1000, 2000]);
    expect(sent).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it("caps the pause at 30 s, and jitters it down to half", async () => {
    let failures = 7;
    const capped = setup(async () => {
      if (failures-- > 0) throw new Error("ECONNREFUSED");
    });
    capped.queue.push(record());
    await capped.queue.idle();
    expect(capped.sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    let once = 1;
    const jittered = setup(
      async () => {
        if (once-- > 0) throw new Error("ECONNREFUSED");
      },
      { random: () => 0 },
    );
    jittered.queue.push(record());
    await jittered.queue.idle();
    expect(jittered.sleeps).toEqual([500]);
  });

  it("drops an event compliance-node rejects, logs it, and sends the rest", async () => {
    const sent: string[] = [];
    const { queue, logger, drops } = setup(async (events) => {
      if (events.some((e) => e.action === "Bad Action")) throw new AuditRejected("events[1].action: Must look like resource.verb");
      sent.push(...events.map((e) => e.eventId));
    });
    const [ok1, bad, ok2] = [record(), record({ action: "Bad Action" }), record()];
    for (const e of [ok1, bad, ok2]) queue.push(e);
    await queue.idle();
    expect(sent).toEqual([ok1.eventId, ok2.eventId]);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ audit_event: bad }), "audit event dropped");
    expect(drops()).toBe(1);
  });

  it("drops the oldest waiting event when the queue is full", async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => (release = resolve));
    const sent: string[] = [];
    const { queue, logger, drops } = setup(
      async (events) => {
        await blocked;
        sent.push(...events.map((e) => e.eventId));
      },
      { maxQueued: 2 },
    );
    const [e1, e2, e3, e4] = [record(), record(), record(), record()];
    queue.push(e1);
    await tick(); // e1 is now in flight
    queue.push(e2);
    queue.push(e3);
    queue.push(e4);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ audit_event: e2, reason: "audit queue full" }), "audit event dropped");
    release();
    await queue.idle();
    expect(sent).toEqual([e1.eventId, e3.eventId, e4.eventId]);
    expect(drops()).toBe(1);
  });

  it("sends what is waiting when it closes", async () => {
    const sent: string[] = [];
    const { queue, drops } = setup(async (events) => void sent.push(...events.map((e) => e.eventId)));
    queue.push(record());
    queue.push(record());
    await queue.close(5000);
    expect(sent).toHaveLength(2);
    expect(drops()).toBe(0);
  });

  it("logs what it could not send before the shutdown timeout", async () => {
    const { queue, logger, drops } = setup(
      async () => {
        throw new Error("ECONNREFUSED");
      },
      { sleep: () => new Promise(() => {}) },
    );
    const e = record();
    queue.push(e);
    await tick(); // the first attempt fails; the queue waits to retry
    await queue.close(20);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ audit_event: e, reason: "not sent before shutdown" }),
      "audit event dropped",
    );
    expect(drops()).toBe(1);
  });

  it("drops events pushed after it closed", async () => {
    const send = jest.fn<AuditQueueOptions["send"]>(async () => {});
    const { queue, logger } = setup(send);
    await queue.close();
    queue.push(record());
    expect(send).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ reason: "gateway shutting down" }), "audit event dropped");
  });
});

describe("complianceSender", () => {
  it("sends Thrift events as the gateway", async () => {
    const { clients, recordAuditEvents } = fakeCompliance();
    const e = record({ details: { status: "403" } });
    await complianceSender(clients)([e]);
    const [rc, events] = recordAuditEvents.mock.calls[0]!;
    expect(rc).toMatchObject({ userId: "gateway", role: "service" });
    expect(events[0]).toMatchObject({
      eventId: e.eventId,
      source: "gateway",
      outcome: compliance.AuditOutcome.DENIED,
      details: { status: "403" },
      resourceId: null,
    });
  });

  it("turns a ValidationError into AuditRejected", async () => {
    const { clients, recordAuditEvents } = fakeCompliance();
    recordAuditEvents.mockRejectedValueOnce(
      new common.ValidationError({
        message: "Audit request is invalid",
        fields: [new common.FieldError({ field: "events[0].action", message: "Must look like resource.verb" })],
      }),
    );
    const err = await complianceSender(clients)([record()]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuditRejected);
    expect((err as Error).message).toBe("Audit request is invalid; events[0].action: Must look like resource.verb");
  });

  it("passes other failures on, so the queue retries", async () => {
    const { clients, recordAuditEvents } = fakeCompliance();
    recordAuditEvents.mockRejectedValueOnce(new ThriftCallError("transport", "refused"));
    await expect(complianceSender(clients)([record()])).rejects.toBeInstanceOf(ThriftCallError);
  });
});
