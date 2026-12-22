import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import pg from "pg";
import { commission, CommissionService, common } from "@brokerflow/contracts";
import { callThrift, createServiceApp, migrate, type Logger } from "@brokerflow/observability";
import { containersDisabled, startPostgres, type StartedService } from "@brokerflow/observability/testing";
import { decide, type Action } from "./domain/lifecycle.js";
import { createHandler } from "./handler.js";
import { int64, type Offer, type Sale } from "./reads.js";
import { CommissionStore, type Caller } from "./store.js";

const { CommissionStatus, PayeeType, PayoutStatus } = commission;
type Client = InstanceType<typeof CommissionService.Client>;
type Money = InstanceType<typeof common.Money>;

const MIGRATIONS = fileURLToPath(new URL("../migrations", import.meta.url));
const STANDARD_ID = "5d1c0a52-0d3e-4f3c-9a51-7d0c2b6a7001";
const SENIOR_ID = "5d1c0a52-0d3e-4f3c-9a51-7d0c2b6a7002";
const PREPARER_WORDS = "You prepared this commission, so someone else must approve or reject it.";

const context = (userId: string, role: string, over: Partial<InstanceType<typeof common.RequestContext>> = {}) =>
  new common.RequestContext({ requestId: randomUUID(), userId, role, correlationId: "c-1", scope: "all", ...over });
const finance = (requestId: string = randomUUID()) => context("u-finance", "finance", { requestId, email: "finance@brokerflow.example" });
const broker = () => context("u-broker", "managing_broker", { email: "broker@brokerflow.example" });
const agent = (email: string) => context("u-agent", "agent", { email, scope: "own" });

const minor = (m: Money) => int64(m.amountMinor);
const page = (p: number, size: number) => new common.PageRequest({ page: p, pageSize: size });

let server: Server | undefined;
let url: string;
const call = <T>(run: (c: Client) => Promise<T>) => callThrift(CommissionService, url, run);
const failure = (run: (c: Client) => Promise<unknown>) => call(run).then(() => undefined, (err: unknown) => err);

async function serve(handler: ReturnType<typeof createHandler>, ready?: () => Promise<void>) {
  server = createServiceApp({ processor: new CommissionService.Processor(handler), ready }).listen(0);
  await new Promise((resolve) => server!.once("listening", resolve));
  url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/thrift`;
}
afterEach(() => {
  server?.close();
  server = undefined;
});

describe("health", () => {
  const notCalled = async (): Promise<never> => {
    throw new Error("not called");
  };
  const unused = { store: new CommissionStore(new pg.Pool()), readTransaction: notCalled, readOffer: notCalled };

  it("answers health over Thrift", async () => {
    await serve(createHandler("test", undefined, unused));
    const status = await call((c) => c.health());
    expect(status.service).toBe("commission-node");
    expect(status.state).toBe(common.HealthState.OK);
  });

  it("reports DOWN when the database is unreachable", async () => {
    const ready = async () => {
      throw new Error("connection refused");
    };
    await serve(createHandler("test", ready, unused), ready);
    expect((await call((c) => c.health())).state).toBe(common.HealthState.DOWN);
  });
});

(containersDisabled ? describe.skip : describe)("CommissionService on Postgres 16", () => {
  let postgres: StartedService;
  let pool: pg.Pool;
  let store: CommissionStore;
  const sales = new Map<string, Sale>();
  const offers = new Map<string, Offer>();
  const down = { transaction: false, property: false };
  const error = jest.fn();

  const readTransaction = async (_rc: unknown, id: string): Promise<Sale> => {
    if (down.transaction) throw new common.Unavailable({ message: "transaction-go did not answer", dependency: "transaction-go" });
    const sale = sales.get(id); // as transaction-go: the id must come lower-cased
    if (!sale) throw new common.NotFound({ message: `transaction ${id} not found` });
    return sale;
  };
  const readOffer = async (_rc: unknown, id: string): Promise<Offer> => {
    if (down.property) throw new common.Unavailable({ message: "property-go did not answer", dependency: "property-go" });
    const offer = offers.get(id);
    if (!offer) throw new common.NotFound({ message: "offer not found" });
    return offer;
  };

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
  beforeEach(async () => {
    down.transaction = false;
    down.property = false;
    error.mockClear();
    await serve(createHandler("test", undefined, { store, readTransaction, readOffer, logger: { error } as unknown as Logger }));
  });

  /** A closed sale ($500,000 unless said otherwise) opened from an offer on Riley Agent's listing. */
  function closedSale(over: Partial<Sale> = {}, amountMinor = 50_000_000): string {
    const id = randomUUID();
    const offerId = randomUUID();
    sales.set(id, { id, address: "12 Harbour St", closed: true, offerId, ...over });
    offers.set(offerId, { amountMinor, currency: "USD", agent: { id: "a-1", name: "Riley Agent", email: "Riley.Agent@BrokerFlow.example" } });
    return id;
  }
  const request = (transactionId: string, over: Partial<InstanceType<typeof commission.CalculateRequest>> = {}) =>
    new commission.CalculateRequest({ transactionId, planId: STANDARD_ID, rateBps: 300, referralPayee: "Acme Referrals", ...over });
  const calculate = (t: string, rc = finance(), over: Partial<InstanceType<typeof commission.CalculateRequest>> = {}) =>
    call((c) => c.calculate(rc, request(t, over)));

  /** The audit events about one resource, in the order they were written. */
  const events = async (resourceId: string) =>
    (
      await pool.query(
        `SELECT action, resource_type, resource_id, actor_id, role, details, source FROM audit_outbox
         WHERE resource_id = $1 ORDER BY xmin::text::bigint`,
        [resourceId],
      )
    ).rows;

  describe("calculate", () => {
    it("works out the spec's example and saves a draft for the listing agent", async () => {
      const t = closedSale();
      const draft = await calculate(t);
      expect(draft).toMatchObject({
        transactionId: t,
        propertyAddress: "12 Harbour St",
        agentId: "a-1",
        agentName: "Riley Agent",
        planId: STANDARD_ID,
        planName: "Standard 70/30",
        status: CommissionStatus.DRAFT,
        preparedBy: "u-finance",
        preparedAt: expect.any(String),
        payouts: [],
      });
      const b = draft.breakdown;
      expect({
        salePrice: minor(b.salePrice),
        gross: minor(b.gross),
        referral: minor(b.referral),
        agentShare: minor(b.agentShare),
        brokerageShare: minor(b.brokerageShare),
        brokerageFee: minor(b.brokerageFee),
        agentNet: minor(b.agentNet),
        brokerageTotal: minor(b.brokerageTotal),
      }).toEqual({
        salePrice: 50_000_000,
        gross: 1_500_000,
        referral: 375_000,
        agentShare: 787_500,
        brokerageShare: 337_500,
        brokerageFee: 39_500,
        agentNet: 748_000,
        brokerageTotal: 377_000,
      });
      expect(b).toMatchObject({ rateBps: 300, referralPayee: "Acme Referrals", referralBps: 2500, agentSplitBps: 7000 });
      expect(b.gross.currency).toBe("USD");
      const { rows } = await pool.query("SELECT agent_email, referral_payee, rate_bps FROM calculations WHERE id = $1", [draft.id]);
      expect(rows).toEqual([{ agent_email: "riley.agent@brokerflow.example", referral_payee: "Acme Referrals", rate_bps: 300 }]);
    });

    it("reads the transaction by its lower-case id, however it was typed", async () => {
      const t = closedSale();
      expect((await calculate(t.toUpperCase())).transactionId).toBe(t);
    });

    it("cleans the referral payee, and a blank one means no referral", async () => {
      const t = closedSale();
      const withSpaces = await calculate(t, finance(), { referralPayee: "  Acme\u0007 Referrals " });
      expect(withSpaces.breakdown.referralPayee).toBe("Acme Referrals");
      const blank = await calculate(t, finance(), { referralPayee: " \u0007 " });
      expect(blank.breakdown.referralPayee ?? undefined).toBeUndefined();
      expect(minor(blank.breakdown.referral)).toBe(0);
      expect(minor(blank.breakdown.agentNet)).toBe(1_010_500);
    });

    it("refuses a sale that hasn't closed, and one typed in without an offer", async () => {
      const active = closedSale({ closed: false });
      expect(await failure((c) => c.calculate(finance(), request(active)))).toEqual(
        new common.Conflict({ message: "Commission can be worked out only after the sale closes." }),
      );
      const typedIn = closedSale({ offerId: undefined });
      expect(await failure((c) => c.calculate(finance(), request(typedIn)))).toEqual(
        new common.Conflict({ message: "This transaction wasn't opened from an offer, so it has no sale price." }),
      );
    });

    it("refuses an unknown plan, and a referral on a plan with no referral fee", async () => {
      const t = closedSale();
      for (const planId of [randomUUID(), "not-a-uuid"]) {
        expect(await failure((c) => c.calculate(finance(), request(t, { planId })))).toEqual(
          new common.NotFound({ message: "Commission plan not found." }),
        );
      }
      const noReferral = await call((c) =>
        c.createPlan(broker(), new commission.CreatePlanRequest({ name: `No referral ${randomUUID()}`, agentSplitBps: 7000, brokerageFeeMinor: 0 as never, referralBps: 0 })),
      );
      expect(await failure((c) => c.calculate(finance(), request(t, { planId: noReferral.id })))).toEqual(
        new common.ValidationError({
          message: "Check the highlighted fields.",
          fields: [new common.FieldError({ field: "referralPayee", message: "This plan has no referral fee." })],
        }),
      );
      expect((await calculate(t, finance(), { planId: noReferral.id.toUpperCase(), referralPayee: undefined })).planId).toBe(noReferral.id);
    });

    it("refuses invalid input, naming each field", async () => {
      const err = await failure((c) => c.calculate(finance(), request(closedSale(), { planId: " ", rateBps: 0, referralPayee: "x".repeat(121) })));
      expect(err).toEqual(
        new common.ValidationError({
          message: "Check the highlighted fields.",
          fields: [
            new common.FieldError({ field: "planId", message: "Choose a commission plan." }),
            new common.FieldError({ field: "rateBps", message: "Enter a rate from 0.01% to 10%." }),
            new common.FieldError({ field: "referralPayee", message: "Enter who referred the buyer, in 120 characters or fewer." }),
          ],
        }),
      );
    });

    it("answers Unavailable when transaction-go or property-go is down, and NotFound for an unknown transaction", async () => {
      const t = closedSale();
      down.transaction = true;
      expect(await failure((c) => c.calculate(finance(), request(t)))).toEqual(
        new common.Unavailable({ message: "transaction-go did not answer", dependency: "transaction-go" }),
      );
      down.transaction = false;
      down.property = true;
      expect(await failure((c) => c.calculate(finance(), request(t)))).toEqual(
        new common.Unavailable({ message: "property-go did not answer", dependency: "property-go" }),
      );
      expect(await failure((c) => c.calculate(finance(), request(randomUUID())))).toBeInstanceOf(common.NotFound);
      expect(await events(t)).toEqual([]);
    });

    it("answers a repeated request with the original and records one event, even while transaction-go is down", async () => {
      const t = closedSale();
      const rc = finance();
      const first = await calculate(t, rc);
      expect(await calculate(t, rc)).toEqual(first);
      down.transaction = true;
      expect(await calculate(t.toUpperCase(), rc)).toEqual(first);
      expect(await events(t)).toHaveLength(1);
      expect(await failure((c) => c.calculate(rc, request(closedSale())))).toEqual(
        new common.Conflict({ message: "This request id was already used for another transaction." }),
      );
    });

    it("answers a late repeat of a replaced draft's request with the current draft, changing nothing", async () => {
      const t = closedSale();
      const rc = finance();
      await calculate(t, rc);
      const second = await calculate(t, finance(), { planId: SENIOR_ID });
      down.transaction = true;
      expect(await calculate(t, rc)).toEqual(second);
      expect(await events(t)).toHaveLength(2);
    });

    it("replaces a draft; after a rejection it makes a new draft and keeps the rejected one", async () => {
      const t = closedSale();
      const first = await calculate(t);
      const second = await calculate(t, finance(), { planId: SENIOR_ID });
      expect(second.id).not.toBe(first.id);
      expect(second.planName).toBe("Senior 80/20");
      await call((c) => c.submit(finance(), t));
      const rejected = await call((c) => c.reject(broker(), t, "  Use the senior plan's referral\u0007 "));
      expect(rejected).toMatchObject({ status: CommissionStatus.REJECTED, rejectionReason: "Use the senior plan's referral", decidedBy: "u-broker" });
      const third = await calculate(t);
      expect((await call((c) => c.getCommission(finance(), t))).commission?.id).toBe(third.id);
      const listed = await call((c) => c.listCommissions(finance(), new commission.CommissionFilter(), page(1, 100)));
      expect(listed.items.filter((i) => i.transactionId === t).map((i) => [i.id, i.status])).toEqual([
        [third.id, CommissionStatus.DRAFT],
        [second.id, CommissionStatus.REJECTED],
      ]);
      expect(listed.items.find((i) => i.id === first.id)).toBeUndefined();
    });
  });

  it("goes from draft to paid, one audit event per change", async () => {
    const t = closedSale();
    const draft = await calculate(t);
    const submitted = await call((c) => c.submit(finance(), t));
    expect(submitted).toMatchObject({ status: CommissionStatus.SUBMITTED, submittedAt: expect.any(String) });
    expect(submitted.decidedBy ?? undefined).toBeUndefined();
    const approved = await call((c) => c.approve(broker(), t.toUpperCase()));
    expect(approved).toMatchObject({ status: CommissionStatus.APPROVED, decidedBy: "u-broker", decidedAt: expect.any(String) });
    expect(Date.parse(approved.decidedAt!)).toBeGreaterThanOrEqual(Date.parse(submitted.submittedAt!));
    const generated = await call((c) => c.generatePayouts(finance(), t));
    expect(generated.status).toBe(CommissionStatus.PAYOUTS_GENERATED);
    expect(generated.payouts.map((p) => [p.payeeType, p.payee, minor(p.amount), p.amount.currency, p.status])).toEqual([
      [PayeeType.AGENT, "Riley Agent", 748_000, "USD", PayoutStatus.GENERATED],
      [PayeeType.REFERRAL, "Acme Referrals", 375_000, "USD", PayoutStatus.GENERATED],
    ]);
    const [agentPayout, referralPayout] = generated.payouts;
    const half = await call((c) => c.markPaid(finance(), t, agentPayout!.id.toUpperCase()));
    expect(half.status).toBe(CommissionStatus.PAYOUTS_GENERATED);
    expect(half.payouts[0]).toMatchObject({ status: PayoutStatus.PAID, paidBy: "u-finance", paidAt: expect.any(String) });
    expect(half.payouts[1]!.status).toBe(PayoutStatus.GENERATED);
    const paid = await call((c) => c.markPaid(finance(), t, referralPayout!.id));
    expect(paid.status).toBe(CommissionStatus.PAID);
    expect(paid.payouts.map((p) => p.status)).toEqual([PayoutStatus.PAID, PayoutStatus.PAID]);

    const transaction = { resource_type: "transaction", resource_id: t, source: "commission-node" };
    const id = draft.id;
    expect(await events(t)).toEqual([
      { ...transaction, action: "commission.calculate", actor_id: "u-finance", role: "finance", details: { calculationId: id, planId: STANDARD_ID, rateBps: "300" } },
      { ...transaction, action: "commission.submit", actor_id: "u-finance", role: "finance", details: { calculationId: id } },
      { ...transaction, action: "commission.approve", actor_id: "u-broker", role: "managing_broker", details: { calculationId: id } },
      { ...transaction, action: "payout.generate", actor_id: "u-finance", role: "finance", details: { calculationId: id, payouts: "2" } },
      { ...transaction, action: "payout.pay", actor_id: "u-finance", role: "finance", details: { calculationId: id, payoutId: agentPayout!.id } },
      { ...transaction, action: "payout.pay", actor_id: "u-finance", role: "finance", details: { calculationId: id, payoutId: referralPayout!.id } },
    ]);
  });

  it("pays a commission at once when nothing is owed above zero", async () => {
    // $20,000 at 2.5%, no referral: all of the agent's $350 share goes to the brokerage fee.
    const t = closedSale({}, 2_000_000);
    const draft = await calculate(t, finance(), { rateBps: 250, referralPayee: undefined });
    expect([minor(draft.breakdown.agentShare), minor(draft.breakdown.brokerageFee), minor(draft.breakdown.agentNet)]).toEqual([35_000, 35_000, 0]);
    await call((c) => c.submit(finance(), t));
    await call((c) => c.approve(broker(), t));
    const paid = await call((c) => c.generatePayouts(finance(), t));
    expect(paid).toMatchObject({ status: CommissionStatus.PAID, payouts: [] });
    expect(await call((c) => c.generatePayouts(finance(), t))).toEqual(paid);
    expect((await events(t)).map((e) => [e.action, e.details])).toEqual([
      ["commission.calculate", { calculationId: draft.id, planId: STANDARD_ID, rateBps: "250" }],
      ["commission.submit", { calculationId: draft.id }],
      ["commission.approve", { calculationId: draft.id }],
      ["payout.generate", { calculationId: draft.id, payouts: "0" }],
    ]);
  });

  it("refuses the preparer's approval or rejection, also when the code is bypassed", async () => {
    const t = closedSale();
    await calculate(t);
    await call((c) => c.submit(finance(), t));
    const preparer = context("u-finance", "managing_broker");
    expect(await failure((c) => c.approve(preparer, t))).toEqual(new common.Conflict({ message: PREPARER_WORDS }));
    expect(await failure((c) => c.reject(preparer, t, "Mine"))).toEqual(new common.Conflict({ message: PREPARER_WORDS }));

    // Rules that forget maker-checker: the table's check still refuses the preparer.
    class CarelessStore extends CommissionStore {
      override change(rc: Caller, transactionId: string, action: Action) {
        return super.change(rc, transactionId, action, (a, current, actorId) => (a.kind === "approve" ? { kind: "approve" } : decide(a, current, actorId)));
      }
    }
    server?.close();
    await serve(createHandler("test", undefined, { store: new CarelessStore(pool), readTransaction, readOffer }));
    expect(await failure((c) => c.approve(preparer, t))).toEqual(new common.Conflict({ message: PREPARER_WORDS }));
    expect((await call((c) => c.getCommission(finance(), t))).commission?.status).toBe(CommissionStatus.SUBMITTED);
    expect((await events(t)).map((e) => e.action)).toEqual(["commission.calculate", "commission.submit"]);
  });

  it("answers a repeat with the same commission and records nothing", async () => {
    const t = closedSale();
    await calculate(t);
    const submitted = await call((c) => c.submit(finance(), t));
    expect(await call((c) => c.submit(finance(), t))).toEqual(submitted);
    await call((c) => c.reject(broker(), t, "Wrong rate"));
    const rejected = await call((c) => c.getCommission(finance(), t));
    expect(await call((c) => c.reject(broker(), t, "Another reason"))).toEqual(rejected.commission);

    const u = closedSale();
    await calculate(u);
    await call((c) => c.submit(finance(), u));
    const approved = await call((c) => c.approve(broker(), u));
    expect(await call((c) => c.approve(broker(), u))).toEqual(approved);
    const generated = await call((c) => c.generatePayouts(finance(), u));
    expect(await call((c) => c.generatePayouts(finance(), u))).toEqual(generated);
    expect(await call((c) => c.approve(broker(), u))).toEqual(generated);
    const payoutId = generated.payouts[0]!.id;
    const once = await call((c) => c.markPaid(finance(), u, payoutId));
    expect(await call((c) => c.markPaid(finance(), u, payoutId))).toEqual(once);
    const paid = await call((c) => c.markPaid(finance(), u, generated.payouts[1]!.id));
    expect(await call((c) => c.markPaid(finance(), u, payoutId))).toEqual(paid);
    expect(await call((c) => c.generatePayouts(finance(), u))).toEqual(paid);

    expect((await events(t)).map((e) => e.action)).toEqual(["commission.calculate", "commission.submit", "commission.reject"]);
    expect((await events(u)).map((e) => e.action)).toEqual([
      "commission.calculate",
      "commission.submit",
      "commission.approve",
      "payout.generate",
      "payout.pay",
      "payout.pay",
    ]);
  });

  it("refuses steps out of order with words that say why", async () => {
    const conflict = (message: string) => new common.Conflict({ message });
    const t = closedSale();
    const none = new common.NotFound({ message: "This transaction has no commission yet." });
    expect(await failure((c) => c.submit(finance(), t))).toEqual(none);
    expect(await failure((c) => c.approve(broker(), t))).toEqual(none);
    expect(await failure((c) => c.reject(broker(), t, "Why"))).toEqual(none);
    expect(await failure((c) => c.generatePayouts(finance(), t))).toEqual(none);
    expect(await failure((c) => c.markPaid(finance(), t, randomUUID()))).toEqual(none);
    expect((await call((c) => c.getCommission(finance(), t))).commission ?? undefined).toBeUndefined();

    await calculate(t);
    expect(await failure((c) => c.approve(broker(), t))).toEqual(conflict("Only a commission waiting for approval can be approved; this commission is a draft."));
    expect(await failure((c) => c.reject(broker(), t, "Why"))).toEqual(conflict("Only a commission waiting for approval can be rejected; this commission is a draft."));
    expect(await failure((c) => c.generatePayouts(finance(), t))).toEqual(
      conflict("Payouts can be generated only for an approved commission; this commission is a draft."),
    );
    expect(await failure((c) => c.markPaid(finance(), t, randomUUID()))).toEqual(
      conflict("Payouts can be marked paid only after they are generated; this commission is a draft."),
    );
    await call((c) => c.submit(finance(), t));
    expect(await failure((c) => c.calculate(finance(), request(t)))).toEqual(
      conflict("This commission is already submitted. Only a draft or a rejected commission can be calculated again."),
    );
    expect(await failure((c) => c.generatePayouts(finance(), t))).toEqual(
      conflict("Payouts can be generated only for an approved commission; this commission is waiting for approval."),
    );
    await call((c) => c.approve(broker(), t));
    expect(await failure((c) => c.reject(broker(), t, "Why"))).toEqual(conflict("Only a commission waiting for approval can be rejected; this commission is approved."));
    await call((c) => c.generatePayouts(finance(), t));
    expect(await failure((c) => c.reject(broker(), t, "Why"))).toEqual(
      conflict("Only a commission waiting for approval can be rejected; this commission is approved with payouts generated."),
    );
    expect(await failure((c) => c.markPaid(finance(), t, randomUUID()))).toEqual(new common.NotFound({ message: "Payout not found." }));
    expect(await failure((c) => c.markPaid(finance(), t, "not-a-uuid"))).toEqual(new common.NotFound({ message: "Payout not found." }));

    const r = closedSale();
    await calculate(r);
    await call((c) => c.submit(finance(), r));
    await call((c) => c.reject(broker(), r, "Why"));
    expect(await failure((c) => c.submit(finance(), r))).toEqual(conflict("Only a draft can be submitted; this commission is rejected."));
    expect(await failure((c) => c.approve(broker(), r))).toEqual(conflict("Only a commission waiting for approval can be approved; this commission is rejected."));
  });

  it("asks for a reason to reject", async () => {
    const t = closedSale();
    await calculate(t);
    await call((c) => c.submit(finance(), t));
    for (const reason of [" \u0007 ", "x".repeat(501)]) {
      expect(await failure((c) => c.reject(broker(), t, reason))).toEqual(
        new common.ValidationError({
          message: "Check the highlighted fields.",
          fields: [new common.FieldError({ field: "reason", message: "Say why the commission is rejected, in 500 characters or fewer." })],
        }),
      );
    }
  });

  it("shows an agent only the commissions of their own listings", async () => {
    const t = closedSale();
    const draft = await calculate(t);
    const own = agent("RILEY.agent@brokerflow.example");
    expect((await call((c) => c.getCommission(own, t))).commission?.id).toBe(draft.id);
    const listed = await call((c) => c.listCommissions(own, new commission.CommissionFilter(), page(1, 100)));
    expect(listed.items.map((i) => i.id)).toContain(draft.id);
    expect(listed.items.every((i) => i.agentName === "Riley Agent")).toBe(true);

    for (const stranger of [agent("someone.else@brokerflow.example"), agent("")]) {
      expect((await call((c) => c.getCommission(stranger, t))).commission ?? undefined).toBeUndefined();
      expect(await call((c) => c.listCommissions(stranger, new commission.CommissionFilter(), page(1, 20)))).toEqual(
        new commission.CommissionPage({ items: [], page: new common.PageInfo({ page: 1, pageSize: 20, total: 0 }) }),
      );
    }
  });

  it("lists by status, newest first, a page at a time", async () => {
    const t = closedSale();
    await calculate(t);
    const submitted = await call((c) => c.submit(finance(), t));
    const filter = new commission.CommissionFilter({ status: CommissionStatus.SUBMITTED });
    const first = await call((c) => c.listCommissions(finance(), filter, page(1, 1)));
    expect(first.items.map((i) => i.id)).toEqual([submitted.id]);
    expect(first.page).toEqual(new common.PageInfo({ page: 1, pageSize: 1, total: first.page.total }));
    expect(first.page.total).toBeGreaterThanOrEqual(1);
    const defaults = await call((c) => c.listCommissions(finance(), new commission.CommissionFilter(), new common.PageRequest()));
    expect(defaults.page).toMatchObject({ page: 1, pageSize: 20 });
    expect(await failure((c) => c.listCommissions(finance(), filter, page(0, 101)))).toEqual(
      new common.ValidationError({
        message: "Check the highlighted fields.",
        fields: [
          new common.FieldError({ field: "page.page", message: "Must be 1 or more" }),
          new common.FieldError({ field: "page.pageSize", message: "Must be 1–100" }),
        ],
      }),
    );
    expect(await failure((c) => c.listCommissions(finance(), new commission.CommissionFilter({ status: 99 as never }), page(1, 20)))).toEqual(
      new common.ValidationError({ message: "Check the highlighted fields.", fields: [new common.FieldError({ field: "filter.status", message: "Choose a status." })] }),
    );
  });

  describe("plans", () => {
    const planRequest = (over: Partial<InstanceType<typeof commission.CreatePlanRequest>> = {}) =>
      new commission.CreatePlanRequest({ name: `Team ${randomUUID().slice(0, 8)}`, agentSplitBps: 6000, brokerageFeeMinor: 25_000 as never, referralBps: 1000, ...over });

    it("lists the seeded plans", async () => {
      const plans = await call((c) => c.listPlans(broker()));
      const standard = plans.find((p) => p.id === STANDARD_ID)!;
      expect(standard).toMatchObject({ name: "Standard 70/30", agentSplitBps: 7000, referralBps: 2500 });
      expect(minor(standard.brokerageFee)).toBe(39_500);
      expect(plans.find((p) => p.id === SENIOR_ID)).toMatchObject({ name: "Senior 80/20", agentSplitBps: 8000 });
    });

    it("adds a plan with its event, newest first; a repeat answers the same plan", async () => {
      const rc = broker();
      const plan = await call((c) => c.createPlan(rc, planRequest()));
      expect(plan).toMatchObject({ name: expect.stringMatching(/^Team /), agentSplitBps: 6000, referralBps: 1000 });
      expect(minor(plan.brokerageFee)).toBe(25_000);
      expect((await call((c) => c.listPlans(broker())))[0]).toEqual(plan);
      expect(await call((c) => c.createPlan(rc, planRequest({ name: "Something else" })))).toEqual(plan);
      expect(await events(plan.id)).toEqual([
        { action: "plan.create", resource_type: "commission_plan", resource_id: plan.id, actor_id: "u-broker", role: "managing_broker", details: { name: plan.name }, source: "commission-node" },
      ]);
    });

    it("cleans the name and refuses a name already used", async () => {
      const name = `North ${randomUUID().slice(0, 8)}`;
      const plan = await call((c) => c.createPlan(broker(), planRequest({ name: ` ${name}\u0007 ` })));
      expect(plan.name).toBe(name);
      expect(await failure((c) => c.createPlan(broker(), planRequest({ name })))).toEqual(new common.Conflict({ message: "A plan with this name already exists." }));
    });

    it("refuses invalid fields, naming each", async () => {
      expect(await failure((c) => c.createPlan(broker(), planRequest({ name: "", agentSplitBps: 10_001, brokerageFeeMinor: 1_000_001 as never, referralBps: 5001 })))).toEqual(
        new common.ValidationError({
          message: "Check the highlighted fields.",
          fields: [
            new common.FieldError({ field: "name", message: "Enter a plan name of 80 characters or fewer." }),
            new common.FieldError({ field: "agentSplitBps", message: "Enter an agent split from 0% to 100%." }),
            new common.FieldError({ field: "brokerageFee", message: "Enter a fee from $0 to $10,000." }),
            new common.FieldError({ field: "referralBps", message: "Enter a referral fee from 0% to 50%." }),
          ],
        }),
      );
    });
  });
});
