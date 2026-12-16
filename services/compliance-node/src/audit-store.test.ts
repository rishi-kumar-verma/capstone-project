import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { compliance } from "@brokerflow/contracts";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";
import { validateEvents } from "./audit.js";
import { AuditStore } from "./audit-store.js";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const { AuditEvent, AuditFilter, AuditOutcome } = compliance;

function event(resourceId: string, over: Record<string, unknown> = {}) {
  return new AuditEvent({
    eventId: randomUUID(),
    occurredAt: "2027-01-05T10:00:00.000Z",
    source: "transaction-go",
    actorId: "u-coordinator",
    role: "coordinator",
    action: "milestone.complete",
    resourceType: "transaction",
    resourceId,
    outcome: AuditOutcome.SUCCESS,
    details: { milestone: "Home inspection" },
    requestId: "r-1",
    correlationId: "c-1",
    traceId: "0af7651916cd43dd8448eb211c80319c",
    ...over,
  });
}

// audit_events refuses DELETE, so each test uses its own resource id instead of cleaning up.
(containersDisabled ? describe.skip : describe)("AuditStore on Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let store: AuditStore;

  beforeAll(async () => {
    postgres = await startPostgres();
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query("CREATE SCHEMA compliance");
    await admin.end();
    await migrate(postgres.url, MIGRATIONS, "compliance");
    pool = new pg.Pool({ connectionString: postgres.url, options: "-c search_path=compliance" });
    store = new AuditStore(pool);
  });
  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  const byResource = (resourceId: string, over: Record<string, unknown> = {}) =>
    store.list(new AuditFilter({ resourceType: "transaction", resourceId, ...over }), 1, 20);

  it("round-trips every field", async () => {
    const r = randomUUID();
    const e = event(r);
    await store.record([e]);
    const { items, total } = await byResource(r);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      eventId: e.eventId,
      occurredAt: "2027-01-05T10:00:00.000Z",
      source: "transaction-go",
      actorId: "u-coordinator",
      role: "coordinator",
      action: "milestone.complete",
      resourceType: "transaction",
      resourceId: r,
      outcome: AuditOutcome.SUCCESS,
      details: { milestone: "Home inspection" },
      requestId: "r-1",
      correlationId: "c-1",
      traceId: "0af7651916cd43dd8448eb211c80319c",
    });
  });

  it("stores a repeated batch once", async () => {
    const r = randomUUID();
    const batch = [event(r), event(r)];
    await store.record(batch);
    await store.record(batch);
    expect((await byResource(r)).total).toBe(2);
  });

  it("stores nothing when one event of the batch cannot be stored", async () => {
    const r = randomUUID();
    await expect(store.record([event(r), event(r, { outcome: 9 })])).rejects.toThrow(/null value in column "outcome"/);
    expect((await byResource(r)).total).toBe(0);
  });

  it("can store the longest ids the rules let through", async () => {
    const wide = () => Array.from({ length: 200 }, () => String.fromCharCode(0x4e00 + Math.floor(Math.random() * 20_000))).join("");
    const r = wide();
    const e = event(r, { actorId: wide(), resourceType: wide(), requestId: randomBytes(4000).toString("hex") });
    expect(validateEvents([e])).toEqual([]);
    await store.record([e]);
    expect((await store.list(new AuditFilter({ resourceId: r }), 1, 20)).items).toMatchObject([{ eventId: e.eventId, requestId: e.requestId }]);
  });

  it("lists newest first, then by insertion order, a page at a time", async () => {
    const r = randomUUID();
    const first = event(r, { occurredAt: "2027-01-05T09:00:00.000Z" });
    const second = event(r, { occurredAt: "2027-01-05T11:00:00.000Z" });
    const third = event(r, { occurredAt: "2027-01-05T11:00:00.000Z" });
    await store.record([first, second, third]);
    expect((await byResource(r)).items.map((e) => e.eventId)).toEqual([third.eventId, second.eventId, first.eventId]);
    const page2 = await store.list(new AuditFilter({ resourceId: r }), 2, 2);
    expect(page2).toMatchObject({ total: 3, items: [{ eventId: first.eventId }] });
  });

  it("filters by actor, action, outcome and time range", async () => {
    const r = randomUUID();
    const login = event(r, { actorId: "u-finance", action: "auth.login", occurredAt: "2027-01-04T23:59:59.000Z" });
    const denied = event(r, { actorId: "u-finance", action: "transaction.create", outcome: AuditOutcome.DENIED, occurredAt: "2027-01-05T08:00:00.000Z" });
    const done = event(r, { occurredAt: "2027-01-06T00:00:00.000Z" });
    await store.record([login, denied, done]);
    const ids = async (over: Record<string, unknown>) => (await byResource(r, over)).items.map((e) => e.eventId);
    expect(await ids({ actorId: "u-finance" })).toEqual([denied.eventId, login.eventId]);
    expect(await ids({ action: "auth.login" })).toEqual([login.eventId]);
    expect(await ids({ outcome: AuditOutcome.DENIED })).toEqual([denied.eventId]);
    expect(await ids({ from: "2027-01-05T00:00:00.000Z", to: "2027-01-06T00:00:00.000Z" })).toEqual([denied.eventId]);
  });
});
