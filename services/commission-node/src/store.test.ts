import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import pg from "pg";
import { migrate } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";
import { decide, Refused, type Breakdown } from "./domain/lifecycle.js";
import { split } from "./domain/money.js";
import { CommissionStore, type Caller, type Draft } from "./store.js";

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const STANDARD_ID = "5d1c0a52-0d3e-4f3c-9a51-7d0c2b6a7001";
const STANDARD = { agentSplitBps: 7000, brokerageFeeMinor: 39_500, referralBps: 2500 };

const finance = (requestId: string = randomUUID()): Caller => ({ userId: "u-finance", role: "finance", requestId, correlationId: "c-1" });
const broker = (requestId: string = randomUUID()): Caller => ({ userId: "u-broker", role: "managing_broker", requestId });

const breakdown = (referralPayee?: string): Breakdown => ({
  salePriceMinor: 50_000_000,
  rateBps: 300,
  plan: STANDARD,
  referralPayee,
  ...split({ salePriceMinor: 50_000_000, rateBps: 300, plan: STANDARD, referral: Boolean(referralPayee) }),
});

const draft = (transactionId: string, over: Partial<Draft> = {}): Draft => ({
  transactionId,
  propertyAddress: "12 Harbour St",
  agentId: "a-1",
  agentName: "Riley Agent",
  agentEmail: "riley@brokerflow.example",
  planId: STANDARD_ID,
  planName: "Standard 70/30",
  currency: "USD",
  breakdown: breakdown("Acme Referrals"),
  ...over,
});

/** What the rules refused, as the handler will answer it. */
const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (err: unknown) => (err instanceof Refused ? err.message : err),
  );

(containersDisabled ? describe.skip : describe)("CommissionStore on Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let store: CommissionStore;

  beforeAll(async () => {
    postgres = await startPostgres();
    const admin = new pg.Client({ connectionString: postgres.url });
    await admin.connect();
    await admin.query("CREATE SCHEMA commission");
    await admin.end();
    await migrate(postgres.url, MIGRATIONS, "commission");
    pool = new pg.Pool({ connectionString: postgres.url, options: "-c search_path=commission" });
    store = new CommissionStore(pool);
  });
  afterAll(async () => {
    await pool?.end();
    await postgres?.stop();
  });

  /** The audit events about one resource, in the order they were written. */
  const events = async (resourceId: string) =>
    (
      await pool.query(
        `SELECT action, resource_type, actor_id, role, details, request_id, correlation_id, source
         FROM audit_outbox WHERE resource_id = $1 ORDER BY xmin::text::bigint`,
        [resourceId],
      )
    ).rows;

  /** When the calculation became paid, as the table keeps it. */
  const paidAt = async (id: string) => (await pool.query<{ paid_at: Date | null }>("SELECT paid_at FROM calculations WHERE id = $1", [id])).rows[0]!.paid_at;

  it("saves a draft with its event, in one transaction", async () => {
    const t = randomUUID();
    const saved = await store.calculate(finance("r-save"), draft(t));
    expect(saved).toMatchObject({
      transactionId: t,
      status: "draft",
      preparedBy: "u-finance",
      preparedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      agentEmail: "riley@brokerflow.example",
      breakdown: breakdown("Acme Referrals"),
      payouts: [],
    });
    expect(await store.current(t)).toEqual(saved);
    expect(await store.replay("r-save")).toEqual({ transactionId: t, calculation: saved });
    expect(await store.replay("r-unknown")).toBeUndefined();
    expect(await store.replay("")).toBeUndefined();
    expect(await events(t)).toEqual([
      {
        action: "commission.calculate",
        resource_type: "transaction",
        actor_id: "u-finance",
        role: "finance",
        details: { calculationId: saved.id, planId: STANDARD_ID, rateBps: "300" },
        request_id: "r-save",
        correlation_id: "c-1",
        source: "commission-node",
      },
    ]);
  });

  it("replaces a draft, and keeps a rejected calculation next to the new one", async () => {
    const t = randomUUID();
    const first = await store.calculate(finance("r-first"), draft(t));
    const second = await store.calculate(finance(), draft(t, { breakdown: breakdown() }));
    expect(second.id).not.toBe(first.id);
    expect(await store.replay("r-first")).toEqual({ transactionId: t, calculation: second });
    expect(await store.current(t)).toEqual(second);

    await store.change(finance(), t, { kind: "submit" });
    await store.change(broker(), t, { kind: "reject", reason: "Wrong rate" });
    const third = await store.calculate(finance(), draft(t));
    expect(await store.current(t)).toEqual(third);
    const all = await store.list({}, 1, 100);
    expect(all.items.filter((c) => c.transactionId === t).map((c) => [c.id, c.status])).toEqual([
      [third.id, "draft"],
      [second.id, "rejected"],
    ]);
  });

  it("answers a late repeat of a replaced draft's request with the current draft, and writes nothing", async () => {
    const t = randomUUID();
    await store.calculate(finance("r-late"), draft(t));
    const second = await store.calculate(finance(), draft(t, { breakdown: breakdown() }));
    // The handler answers a repeat before working anything out; this one raced past that look-up.
    expect(await store.calculate(finance("r-late"), draft(t))).toEqual(second);
    expect(await store.current(t)).toEqual(second);
    expect(await events(t)).toHaveLength(2);
  });

  it("gives two copies of a first request the same commission, saved once", async () => {
    const t = randomUUID();
    const [a, b] = await Promise.all([store.calculate(finance("r-twin"), draft(t)), store.calculate(finance("r-twin"), draft(t))]);
    expect(b).toEqual(a);
    expect(await store.current(t)).toEqual(a);
    expect(await events(t)).toHaveLength(1);
  });

  it("answers the latest rejected calculation when none is live", async () => {
    const t = randomUUID();
    await store.calculate(finance(), draft(t));
    await store.change(finance(), t, { kind: "submit" });
    const rejected = await store.change(broker(), t, { kind: "reject", reason: "Wrong rate" });
    expect(rejected).toMatchObject({ status: "rejected", decidedBy: "u-broker", rejectionReason: "Wrong rate" });
    expect(await store.current(t)).toEqual(rejected);
  });

  it("refuses to calculate once submitted", async () => {
    const t = randomUUID();
    await store.calculate(finance(), draft(t));
    await store.change(finance(), t, { kind: "submit" });
    expect(await refusal(store.calculate(finance(), draft(t)))).toBe(
      "This commission is already submitted. Only a draft or a rejected commission can be calculated again.",
    );
  });

  it("keeps one live calculation per transaction: the loser of a race is refused and records nothing", async () => {
    const t = randomUUID();
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query(
        `INSERT INTO calculations (id, transaction_id, property_address, agent_id, agent_name, agent_email, plan_id, plan_name,
                                   rate_bps, currency, breakdown, status, prepared_by, prepared_at)
         VALUES (gen_random_uuid(), $1, '12 Harbour St', 'a-1', 'Riley Agent', 'riley@brokerflow.example', $2, 'Standard 70/30',
                 300, 'USD', '{}', 'draft', 'u-other', now())`,
        [t, STANDARD_ID],
      );
      const lost = randomUUID();
      const losing = refusal(store.calculate(finance(lost), draft(t)));
      await waitForALockWait(pool);
      await other.query("COMMIT");
      expect(await losing).toBe("The commission changed while it was being worked out. Try again.");
      expect(await store.replay(lost)).toBeUndefined(); // a retry with the same request id works it out again
    } finally {
      other.release();
    }
    expect(await events(t)).toEqual([]);
  });

  it("answers a racing copy of the same request with the copy's calculation", async () => {
    const t = randomUUID();
    const copy = randomUUID();
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query("INSERT INTO calculation_requests (request_id, transaction_id) VALUES ('r-race', $1)", [t]);
      await other.query(
        `INSERT INTO calculations (id, transaction_id, property_address, agent_id, agent_name, agent_email, plan_id, plan_name,
                                   rate_bps, currency, breakdown, status, prepared_by, prepared_at, request_id)
         VALUES ($1, $2, '12 Harbour St', 'a-1', 'Riley Agent', 'riley@brokerflow.example', $3, 'Standard 70/30',
                 300, 'USD', $4, 'draft', 'u-finance', now(), 'r-race')`,
        [copy, t, STANDARD_ID, JSON.stringify(breakdown("Acme Referrals"))],
      );
      const second = store.calculate(finance("r-race"), draft(t));
      await waitForALockWait(pool);
      await other.query("COMMIT");
      expect((await second).id).toBe(copy);
    } finally {
      other.release();
    }
    expect(await events(t)).toEqual([]); // the copy's own event was not written by this test
  });

  it("refuses a racing copy of a request id that was saved for another transaction", async () => {
    const t = randomUUID();
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query("INSERT INTO calculation_requests (request_id, transaction_id) VALUES ('r-race-other', $1)", [randomUUID()]);
      const losing = refusal(store.calculate(finance("r-race-other"), draft(t)));
      await waitForALockWait(pool);
      await other.query("COMMIT");
      expect(await losing).toBe("This request id was already used for another transaction.");
    } finally {
      other.release();
    }
    expect(await store.current(t)).toBeUndefined();
    expect(await events(t)).toEqual([]);
  });

  it("refuses a request id used for another transaction, and answers the original for its own", async () => {
    const t = randomUUID();
    const saved = await store.calculate(finance("r-shared"), draft(t));
    // The handler looks the request id up first; the store also holds when two copies race past that look-up.
    expect(await store.calculate(finance("r-shared"), draft(t))).toEqual(saved);
    expect(await refusal(store.calculate(finance("r-shared"), draft(randomUUID())))).toBe(
      "This request id was already used for another transaction.",
    );
    expect(await events(t)).toHaveLength(1);
  });

  it("writes each change with its event, and a repeat writes nothing", async () => {
    const t = randomUUID();
    const { id } = await store.calculate(finance(), draft(t));
    const submitted = await store.change(finance("r-submit"), t, { kind: "submit" });
    expect(submitted).toMatchObject({ status: "submitted", submittedAt: expect.any(String) });
    expect(await store.change(finance("r-again"), t, { kind: "submit" })).toEqual(submitted);
    const approved = await store.change(broker(), t, { kind: "approve" });
    expect(approved).toMatchObject({ status: "approved", decidedBy: "u-broker", decidedAt: expect.any(String) });
    const generated = await store.change(finance(), t, { kind: "generatePayouts" });
    expect(generated.status).toBe("payouts_generated");
    expect(generated.payouts.map((p) => [p.payeeType, p.payee, p.amountMinor, p.status])).toEqual([
      ["agent", "Riley Agent", 748_000, "generated"],
      ["referral", "Acme Referrals", 375_000, "generated"],
    ]);
    const [agent, referral] = generated.payouts;
    const half = await store.change(finance(), t, { kind: "markPaid", payoutId: agent!.id });
    expect(half.status).toBe("payouts_generated");
    expect(half.payouts[0]).toMatchObject({ status: "paid", paidBy: "u-finance", paidAt: expect.any(String) });
    expect(await paidAt(id)).toBeNull();
    const paid = await store.change(finance(), t, { kind: "markPaid", payoutId: referral!.id });
    expect(paid.status).toBe("paid");
    expect(await paidAt(id)).toEqual(new Date(paid.payouts[1]!.paidAt!));

    expect((await events(t)).map((e) => [e.action, e.details])).toEqual([
      ["commission.calculate", { calculationId: id, planId: STANDARD_ID, rateBps: "300" }],
      ["commission.submit", { calculationId: id }],
      ["commission.approve", { calculationId: id }],
      ["payout.generate", { calculationId: id, payouts: "2" }],
      ["payout.pay", { calculationId: id, payoutId: agent!.id }],
      ["payout.pay", { calculationId: id, payoutId: referral!.id }],
    ]);
  });

  it("pays a commission at once when nothing is owed above zero", async () => {
    // $20,000 at 2.5%, no referral: all of the agent's $350 share goes to the brokerage fee.
    const input = { salePriceMinor: 2_000_000, rateBps: 250, plan: STANDARD };
    const nothingOwed: Breakdown = { ...input, ...split({ ...input, referral: false }) };
    expect(nothingOwed).toMatchObject({ referralMinor: 0, agentShareMinor: 35_000, feeMinor: 35_000, agentNetMinor: 0 });
    const t = randomUUID();
    const { id } = await store.calculate(finance(), draft(t, { breakdown: nothingOwed }));
    await store.change(finance(), t, { kind: "submit" });
    await store.change(broker(), t, { kind: "approve" });
    const paid = await store.change(finance(), t, { kind: "generatePayouts" });
    expect(paid).toMatchObject({ status: "paid", payouts: [] });
    expect(await paidAt(id)).toBeInstanceOf(Date);
    expect(await store.change(finance(), t, { kind: "generatePayouts" })).toEqual(paid);
    expect((await events(t)).map((e) => [e.action, e.details])).toEqual([
      ["commission.calculate", { calculationId: id, planId: STANDARD_ID, rateBps: "250" }],
      ["commission.submit", { calculationId: id }],
      ["commission.approve", { calculationId: id }],
      ["payout.generate", { calculationId: id, payouts: "0" }],
    ]);
  });

  it("rolls back a change the database refuses: no event, nothing changed", async () => {
    const t = randomUUID();
    await store.calculate(finance(), draft(t));
    const submitted = await store.change(finance(), t, { kind: "submit" });
    // Rules that forget maker-checker: the table's check still refuses the preparer, with the same words.
    const careless: typeof decide = (action, current, actorId) => (action.kind === "approve" ? { kind: "approve" } : decide(action, current, actorId));
    expect(await refusal(store.change(finance(), t, { kind: "approve" }, careless))).toBe(
      "You prepared this commission, so someone else must approve or reject it.",
    );
    expect(await store.current(t)).toEqual(submitted);
    expect((await events(t)).map((e) => e.action)).toEqual(["commission.calculate", "commission.submit"]);
  });

  it("lists newest first, by status and by the listing agent's email, a page at a time", async () => {
    const email = `${randomUUID()}@brokerflow.example`;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.unshift((await store.calculate(finance(), draft(randomUUID(), { agentEmail: email }))).id);
    const t = randomUUID();
    await store.calculate(finance(), draft(t, { agentEmail: email }));
    const submitted = await store.change(finance(), t, { kind: "submit" });
    ids.unshift(submitted.id);

    const first = await store.list({ agentEmail: email }, 1, 3);
    expect(first.total).toBe(4);
    expect(first.items.map((c) => c.id)).toEqual(ids.slice(0, 3));
    const second = await store.list({ agentEmail: email }, 2, 3);
    expect(second).toMatchObject({ total: 4 });
    expect(second.items.map((c) => c.id)).toEqual(ids.slice(3));
    expect(await store.list({ agentEmail: email, status: "submitted" }, 1, 10)).toEqual({ items: [submitted], total: 1 });
    expect(await store.list({ agentEmail: "nobody@brokerflow.example" }, 1, 10)).toEqual({ items: [], total: 0 });
    expect((await store.list({}, 1, 100)).total).toBeGreaterThan(4);
  });

  it("lists the seeded plans and adds one with its event; a repeat answers the same plan", async () => {
    const before = await store.listPlans();
    expect(before.map((p) => p.name)).toEqual(expect.arrayContaining(["Standard 70/30", "Senior 80/20"]));
    expect(await store.plan(STANDARD_ID)).toEqual({ id: STANDARD_ID, name: "Standard 70/30", currency: "USD", ...STANDARD });
    expect(await store.plan("5D1C0A52-0D3E-4F3C-9A51-7D0C2B6A7001")).toBeUndefined(); // the handler lower-cases ids
    expect(await store.plan("not-a-uuid")).toBeUndefined();

    const name = `Team ${randomUUID().slice(0, 8)}`;
    const plan = await store.createPlan(broker("r-plan"), { name, agentSplitBps: 6000, brokerageFeeMinor: 0, referralBps: 0 });
    expect(plan).toEqual({ id: expect.any(String), name, agentSplitBps: 6000, brokerageFeeMinor: 0, referralBps: 0, currency: "USD" });
    expect((await store.listPlans())[0]).toEqual(plan);
    expect(await store.planForRequest("r-plan")).toEqual(plan);
    expect(await store.createPlan(broker("r-plan"), { name: "Other", agentSplitBps: 1, brokerageFeeMinor: 1, referralBps: 1 })).toEqual(plan);
    expect(await refusal(store.createPlan(broker(), { name, agentSplitBps: 1, brokerageFeeMinor: 1, referralBps: 1 }))).toBe(
      "A plan with this name already exists.",
    );
    expect(await events(plan.id)).toEqual([
      expect.objectContaining({ action: "plan.create", resource_type: "commission_plan", actor_id: "u-broker", details: { name } }),
    ]);
  });
});

/** Waits until some session waits for a lock: the racing calculate has reached its insert. */
async function waitForALockWait(pool: pg.Pool): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'");
    if (rows[0]!.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("the racing calculate never waited for the other one");
}
