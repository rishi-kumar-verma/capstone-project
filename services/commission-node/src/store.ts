// commission-node's records in Postgres (ADR-014): plans, calculations and payouts. Each change locks the
// transaction's calculations (SELECT ... FOR UPDATE), lets the lifecycle rules decide, and writes the change and its
// audit event (ADR-009) in one database transaction.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { newEvent, recordEvent } from "@brokerflow/observability";
import {
  decide,
  Refused,
  WORDS,
  type Action,
  type Breakdown,
  type Calculation,
  type Change,
  type CommissionStatus,
  type PayeeType,
  type Payout,
  type PayoutStatus,
} from "./domain/lifecycle.js";
import type { PlanTerms } from "./domain/money.js";

export const SOURCE = "commission-node";

/** Who asks: the RequestContext's fields, for the audit trail and the user columns. */
export interface Caller {
  userId?: string;
  role?: string;
  requestId?: string;
  correlationId?: string;
}

export interface Plan extends PlanTerms {
  id: string;
  name: string;
  currency: string;
}

export interface NewPlan extends PlanTerms {
  name: string;
}

/** A calculation worked out and ready to save as a draft. */
export interface Draft {
  /** transaction-go's own spelling of the id. */
  transactionId: string;
  propertyAddress: string;
  agentId: string;
  agentName: string;
  agentEmail: string;
  planId: string;
  planName: string;
  currency: string;
  breakdown: Breakdown;
}

export interface CommissionFilter {
  status?: CommissionStatus;
  /** Only the calculations of this listing agent. */
  agentEmail?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PLANS = "SELECT id::text, name, agent_split_bps, brokerage_fee_minor, referral_bps, currency FROM commission_plans";

const CALCULATIONS = `
  SELECT id::text, transaction_id, property_address, agent_id, agent_name, agent_email, plan_id::text, plan_name, currency,
         breakdown, status, prepared_by, prepared_at, submitted_at, decided_by, decided_at, rejection_reason
  FROM calculations`;

const ACTIONS: Record<Change["kind"], string> = {
  calculate: "commission.calculate",
  submit: "commission.submit",
  approve: "commission.approve",
  reject: "commission.reject",
  generatePayouts: "payout.generate",
  markPaid: "payout.pay",
};

interface PlanRow {
  id: string;
  name: string;
  agent_split_bps: number;
  brokerage_fee_minor: string; // bigint
  referral_bps: number;
  currency: string;
}

interface CalculationRow {
  id: string;
  transaction_id: string;
  property_address: string;
  agent_id: string;
  agent_name: string;
  agent_email: string;
  plan_id: string;
  plan_name: string;
  currency: string;
  breakdown: Breakdown;
  status: CommissionStatus;
  prepared_by: string;
  prepared_at: Date;
  submitted_at: Date | null;
  decided_by: string | null;
  decided_at: Date | null;
  rejection_reason: string | null;
}

interface PayoutRow {
  id: string;
  calculation_id: string;
  payee_type: PayeeType;
  payee: string;
  amount_minor: string; // bigint
  status: PayoutStatus;
  generated_at: Date;
  paid_at: Date | null;
  paid_by: string | null;
}

const toPlan = (r: PlanRow): Plan => ({
  id: r.id,
  name: r.name,
  agentSplitBps: r.agent_split_bps,
  brokerageFeeMinor: Number(r.brokerage_fee_minor),
  referralBps: r.referral_bps,
  currency: r.currency,
});

const iso = (date: Date | null) => date?.toISOString();

const toPayout = (r: PayoutRow): Payout => ({
  id: r.id,
  payeeType: r.payee_type,
  payee: r.payee,
  amountMinor: Number(r.amount_minor),
  status: r.status,
  generatedAt: r.generated_at.toISOString(),
  paidAt: iso(r.paid_at),
  paidBy: r.paid_by ?? undefined,
});

const toCalculation = (r: CalculationRow, payouts: PayoutRow[]): Calculation => ({
  id: r.id,
  transactionId: r.transaction_id,
  propertyAddress: r.property_address,
  agentId: r.agent_id,
  agentName: r.agent_name,
  agentEmail: r.agent_email,
  planId: r.plan_id,
  planName: r.plan_name,
  currency: r.currency,
  breakdown: r.breakdown,
  status: r.status,
  preparedBy: r.prepared_by,
  preparedAt: r.prepared_at.toISOString(),
  submittedAt: iso(r.submitted_at),
  decidedBy: r.decided_by ?? undefined,
  decidedAt: iso(r.decided_at),
  rejectionReason: r.rejection_reason ?? undefined,
  payouts: payouts.map(toPayout),
});

/** The calculations a query over CALCULATIONS finds, each with its payouts (agent first). */
async function readCalculations(client: pg.ClientBase, query: string, params: unknown[]): Promise<Calculation[]> {
  const { rows } = await client.query<CalculationRow>(query, params);
  if (rows.length === 0) return [];
  const payouts = await client.query<PayoutRow>(
    `SELECT id::text, calculation_id::text, payee_type, payee, amount_minor, status, generated_at, paid_at, paid_by
     FROM payouts WHERE calculation_id = ANY($1::uuid[]) ORDER BY payee_type, id`,
    [rows.map((r) => r.id)],
  );
  return rows.map((r) => toCalculation(r, payouts.rows.filter((p) => p.calculation_id === r.id)));
}

const newestFirst = (a: Calculation, b: Calculation) => b.preparedAt.localeCompare(a.preparedAt) || b.id.localeCompare(a.id);

/** The transaction's current calculation: the one that is not rejected, else its latest rejected one. */
const currentOf = (calculations: Calculation[]) => calculations.find((c) => c.status !== "rejected") ?? [...calculations].sort(newestFirst)[0];

const actorOf = (rc: Caller) => rc.userId || "unknown";

/** The database's clock: one clock for every copy of the service. */
async function clock(client: pg.ClientBase): Promise<Date> {
  const { rows } = await client.query<{ at: Date }>("SELECT clock_timestamp() AS at");
  return rows[0]!.at;
}

/** Whether a statement failed on this constraint or unique index. */
const violates = (err: unknown, constraint: string) => (err as { constraint?: string } | undefined)?.constraint === constraint;

/** The plan's request id is already in the table: a copy of this request saved first. */
class RequestIdTaken extends Error {}

/** The transaction a calculate request id was used for, if it was. */
async function requestedFor(client: pg.ClientBase, requestId: string): Promise<string | undefined> {
  const { rows } = await client.query<{ transaction_id: string }>("SELECT transaction_id FROM calculation_requests WHERE request_id = $1", [requestId]);
  return rows[0]?.transaction_id;
}

/**
 * What a repeated calculate answers, changing nothing: the calculation the request saved, as it stands now, or the
 * transaction's current one when that draft has since been replaced.
 */
async function repeatOf(client: pg.ClientBase, requestId: string, transactionId: string): Promise<Calculation> {
  const [original] = await readCalculations(client, `${CALCULATIONS} WHERE request_id = $1`, [requestId]);
  return original ?? currentOf(await readCalculations(client, `${CALCULATIONS} WHERE transaction_id = $1`, [transactionId]))!;
}

/** A repeat of a request used for `known`, asked again for `transactionId`. */
function answerRepeat(client: pg.ClientBase, requestId: string, known: string, transactionId: string): Promise<Calculation> {
  if (known !== transactionId) throw new Refused(WORDS.requestIdUsed);
  return repeatOf(client, requestId, transactionId);
}

/** Writes a change to an existing calculation, and answers the details of its audit event. */
async function write(client: pg.ClientBase, c: Calculation, change: Change, actor: string, at: Date): Promise<Record<string, string>> {
  const calculationId = c.id;
  switch (change.kind) {
    case "submit":
      await client.query("UPDATE calculations SET status = 'submitted', submitted_at = $2 WHERE id = $1", [c.id, at]);
      return { calculationId };
    case "approve":
      await client.query("UPDATE calculations SET status = 'approved', decided_by = $2, decided_at = $3 WHERE id = $1", [c.id, actor, at]);
      return { calculationId };
    case "reject":
      await client.query(
        "UPDATE calculations SET status = 'rejected', decided_by = $2, decided_at = $3, rejection_reason = $4 WHERE id = $1",
        [c.id, actor, at, change.reason],
      );
      return { calculationId };
    case "generatePayouts":
      for (const p of change.payouts) {
        await client.query(
          `INSERT INTO payouts (id, calculation_id, payee_type, payee, amount_minor, currency, status, generated_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'generated', $7)`,
          [randomUUID(), c.id, p.payeeType, p.payee, p.amountMinor, c.currency, at],
        );
      }
      if (change.paid) await client.query("UPDATE calculations SET status = 'paid', paid_at = $2 WHERE id = $1", [c.id, at]);
      else await client.query("UPDATE calculations SET status = 'payouts_generated' WHERE id = $1", [c.id]);
      return { calculationId, payouts: String(change.payouts.length) };
    case "markPaid":
      await client.query("UPDATE payouts SET status = 'paid', paid_at = $2, paid_by = $3 WHERE id = $1", [change.payoutId, at, actor]);
      if (change.paid) await client.query("UPDATE calculations SET status = 'paid', paid_at = $2 WHERE id = $1", [c.id, at]);
      return { calculationId, payoutId: change.payoutId };
    case "calculate":
      throw new Error("a new calculation is saved by CommissionStore.calculate");
  }
}

export class CommissionStore {
  constructor(private readonly pool: pg.Pool) {}

  /** Every plan, newest first. */
  async listPlans(): Promise<Plan[]> {
    const { rows } = await this.pool.query<PlanRow>(`${PLANS} ORDER BY created_at DESC, name`);
    return rows.map(toPlan);
  }

  /** The plan with this id, which must be a lower-case UUID. */
  async plan(id: string): Promise<Plan | undefined> {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.pool.query<PlanRow>(`${PLANS} WHERE id = $1`, [id]);
    return rows[0] && toPlan(rows[0]);
  }

  /** The plan this request id made, if any. */
  async planForRequest(requestId: string): Promise<Plan | undefined> {
    if (!requestId) return undefined;
    const { rows } = await this.pool.query<PlanRow>(`${PLANS} WHERE request_id = $1`, [requestId]);
    return rows[0] && toPlan(rows[0]);
  }

  /** Saves a plan and its event. A request id used before answers the plan it made; a name used before is refused. */
  async createPlan(rc: Caller, plan: NewPlan): Promise<Plan> {
    const requestId = rc.requestId ?? "";
    try {
      return await this.inTransaction(async (client) => {
        const { rows } = await client.query<PlanRow & { created_at: Date }>(
          `INSERT INTO commission_plans (id, name, agent_split_bps, brokerage_fee_minor, referral_bps, request_id, created_by)
           VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), $7)
           ON CONFLICT (request_id) DO NOTHING
           RETURNING id::text, name, agent_split_bps, brokerage_fee_minor, referral_bps, currency, created_at`,
          [randomUUID(), plan.name, plan.agentSplitBps, plan.brokerageFeeMinor, plan.referralBps, requestId, actorOf(rc)],
        );
        const row = rows[0];
        if (!row) throw new RequestIdTaken();
        const event = newEvent(rc, row.created_at, {
          source: SOURCE,
          action: "plan.create",
          resourceType: "commission_plan",
          resourceId: row.id,
          details: { name: row.name },
        });
        await recordEvent(client, event);
        return toPlan(row);
      });
    } catch (err) {
      if (err instanceof RequestIdTaken) return (await this.planForRequest(requestId))!;
      if (violates(err, "commission_plans_name_key")) throw new Refused(WORDS.planNameUsed);
      throw err;
    }
  }

  /** For a calculate request id seen before: the transaction it was for, and what a repeat of it answers. */
  async replay(requestId: string): Promise<{ transactionId: string; calculation: Calculation } | undefined> {
    if (!requestId) return undefined;
    return this.snapshot(async (client) => {
      const transactionId = await requestedFor(client, requestId);
      return transactionId === undefined ? undefined : { transactionId, calculation: await repeatOf(client, requestId, transactionId) };
    });
  }

  /** The transaction's current calculation; undefined before the first. */
  current(transactionId: string): Promise<Calculation | undefined> {
    return this.snapshot(async (client) => currentOf(await readCalculations(client, `${CALCULATIONS} WHERE transaction_id = $1`, [transactionId])));
  }

  /** One page (from 1) of every calculation that matches, newest first, and how many match in all. */
  list(filter: CommissionFilter, page: number, pageSize: number): Promise<{ items: Calculation[]; total: number }> {
    const where = "WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR agent_email = $2)";
    const params = [filter.status ?? null, filter.agentEmail ?? null];
    return this.snapshot(async (client) => {
      const count = await client.query<{ total: number }>(`SELECT count(*)::int AS total FROM calculations ${where}`, params);
      const items = await readCalculations(client, `${CALCULATIONS} ${where} ORDER BY prepared_at DESC, id LIMIT $3 OFFSET $4`, [
        ...params,
        pageSize,
        (page - 1) * pageSize,
      ]);
      return { items, total: count.rows[0]!.total };
    });
  }

  /**
   * Saves a draft with its event: next to the transaction's rejected calculations, or in place of its draft. A request
   * id used before is answered as a repeat (see repeatOf), or refused when it was for another transaction; the request
   * id is kept with the draft, in the same database transaction.
   */
  async calculate(rc: Caller, draft: Draft): Promise<Calculation> {
    const requestId = rc.requestId ?? "";
    const id = randomUUID();
    try {
      return await this.inTransaction(async (client) => {
        if (requestId) {
          const known = await requestedFor(client, requestId);
          if (known !== undefined) return answerRepeat(client, requestId, known, draft.transactionId);
          // A copy of this request saving at the same moment makes this insert wait for it, then fail: see below.
          await client.query("INSERT INTO calculation_requests (request_id, transaction_id) VALUES ($1, $2)", [requestId, draft.transactionId]);
        }
        const current = currentOf(await readCalculations(client, `${CALCULATIONS} WHERE transaction_id = $1 FOR UPDATE`, [draft.transactionId]));
        const change = decide({ kind: "calculate" }, current, actorOf(rc));
        const at = await clock(client);
        if (change !== "unchanged" && change.kind === "calculate" && change.replaces) {
          await client.query("DELETE FROM calculations WHERE id = $1", [change.replaces]);
        }
        const { breakdown } = draft;
        await client.query(
          `INSERT INTO calculations (id, transaction_id, property_address, agent_id, agent_name, agent_email, plan_id, plan_name,
                                     rate_bps, referral_payee, currency, breakdown, status, prepared_by, prepared_at, request_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'draft', $13, $14, NULLIF($15, ''))`,
          [
            id,
            draft.transactionId,
            draft.propertyAddress,
            draft.agentId,
            draft.agentName,
            draft.agentEmail,
            draft.planId,
            draft.planName,
            breakdown.rateBps,
            breakdown.referralPayee ?? null,
            draft.currency,
            JSON.stringify(breakdown),
            actorOf(rc),
            at,
            requestId,
          ],
        );
        const details = { calculationId: id, planId: draft.planId, rateBps: String(breakdown.rateBps) };
        await recordEvent(client, this.event(rc, at, "calculate", draft.transactionId, details));
        return (await readCalculations(client, `${CALCULATIONS} WHERE id = $1`, [id]))[0]!;
      });
    } catch (err) {
      // A copy of this request, racing this one, saved first: answer as a repeat of it.
      if (requestId && violates(err, "calculation_requests_pkey")) {
        return this.snapshot(async (client) => answerRepeat(client, requestId, (await requestedFor(client, requestId))!, draft.transactionId));
      }
      // Another calculate for this transaction saved first.
      if (violates(err, "calculations_one_live")) throw new Refused(WORDS.changedMeanwhile);
      throw err;
    }
  }

  /**
   * Locks the transaction's calculations, asks `rules` (the lifecycle's, unless a test replaces them) what the action
   * changes, and writes that with its audit event. A repeat ("unchanged") writes nothing. Answers the calculation as
   * it now stands.
   */
  async change(rc: Caller, transactionId: string, action: Action, rules: typeof decide = decide): Promise<Calculation> {
    try {
      return await this.inTransaction(async (client) => {
        const current = currentOf(await readCalculations(client, `${CALCULATIONS} WHERE transaction_id = $1 FOR UPDATE`, [transactionId]));
        const change = rules(action, current, actorOf(rc));
        if (change === "unchanged") return current!;
        const at = await clock(client);
        const details = await write(client, current!, change, actorOf(rc), at);
        await recordEvent(client, this.event(rc, at, change.kind, current!.transactionId, details));
        return (await readCalculations(client, `${CALCULATIONS} WHERE id = $1`, [current!.id]))[0]!;
      });
    } catch (err) {
      // Maker-checker, held by the table too: the preparer can't be the one who decides.
      if (violates(err, "calculations_check")) throw new Refused(WORDS.preparer);
      throw err;
    }
  }

  /** An event about a transaction's commission, so that the transaction's Activity lists it. */
  private event(rc: Caller, at: Date, kind: Change["kind"], transactionId: string, details: Record<string, string>) {
    return newEvent(rc, at, { source: SOURCE, action: ACTIONS[kind], resourceType: "transaction", resourceId: transactionId, details });
  }

  /** Runs `run` in a read-only transaction that sees one moment, so a page agrees with its total. */
  private snapshot<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    return this.inTransaction(run, "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  }

  private async inTransaction<T>(run: (client: pg.PoolClient) => Promise<T>, begin = "BEGIN"): Promise<T> {
    const client = await this.pool.connect();
    let broken = false;
    try {
      await client.query(begin);
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {
        broken = true; // the connection is gone: the pool must not reuse it
      });
      throw err; // the first error is the one to report
    } finally {
      client.release(broken);
    }
  }
}
