// Implements the generated CommissionService Thrift interface (ADR-014): reads the sale from transaction-go and
// property-go (reads.ts), applies the rules (domain/), saves through store.ts, and maps the answers and refusals to the
// contract. Each handler declares exactly the parameters of its IDL function: the generated processor counts them.
import { commission, common } from "@brokerflow/contracts";
import { healthStatus, type Logger, type ReadyCheck } from "@brokerflow/observability";
import { Missing, Refused, WORDS, type Action, type Breakdown, type Calculation, type CommissionStatus } from "./domain/lifecycle.js";
import { split } from "./domain/money.js";
import { checkCalculate, checkPlan, checkReason, cleanText, MESSAGES, type FieldProblem } from "./domain/validate.js";
import { int64, type ReadOffer, type ReadTransaction, type RequestContext } from "./reads.js";
import type { CommissionStore, Plan } from "./store.js";

export const SERVICE_NAME = "commission-node";

const INVALID = "Check the highlighted fields.";
const MAX_PAGE_SIZE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CalculateRequest = InstanceType<typeof commission.CalculateRequest>;
type CreatePlanRequest = InstanceType<typeof commission.CreatePlanRequest>;
type CommissionFilter = InstanceType<typeof commission.CommissionFilter>;
type PageRequest = InstanceType<typeof common.PageRequest>;
type ThriftEnum = Record<string | number, string | number>;

export interface Dependencies {
  store: CommissionStore;
  readTransaction: ReadTransaction;
  readOffer: ReadOffer;
  logger?: Pick<Logger, "error">;
}

/** An id as the store keeps it: a UUID in lower case, however it was typed. Other ids stay as they are. */
export function idKey(id: string | null | undefined): string {
  const value = id ?? "";
  return UUID.test(value) ? value.toLowerCase() : value;
}

/**
 * The listing agent's email a caller is limited to: null when they see every commission, "" when they see none (an
 * "own" caller without an email). Any scope but "all" (or none) counts as "own", as in the other services.
 */
function ownEmail(rc: RequestContext | null | undefined): string | null {
  if ((rc?.scope || "all") === "all") return null;
  return (rc?.email ?? "").toLowerCase();
}

const invalid = (problems: FieldProblem[]) =>
  new common.ValidationError({ message: INVALID, fields: problems.map((p) => new common.FieldError(p)) });

/** writeI64 takes a plain number. */
const money = (amountMinor: number, currency: string) => new common.Money({ amountMinor: amountMinor as never, currency });

/** "payouts_generated" -> CommissionStatus.PAYOUTS_GENERATED: the contract's names are the domain's in capitals. */
const enumValue = (e: unknown, name: string) => (e as ThriftEnum)[name.toUpperCase()] as number;

/** CommissionStatus.PAYOUTS_GENERATED -> "payouts_generated"; undefined for a value the enum doesn't have. */
function enumName<T extends string>(e: unknown, value: number): T | undefined {
  const name = (e as ThriftEnum)[value];
  return typeof name === "string" ? (name.toLowerCase() as T) : undefined;
}

export function toThriftPlan(p: Plan): InstanceType<typeof commission.CommissionPlan> {
  return new commission.CommissionPlan({
    id: p.id,
    name: p.name,
    agentSplitBps: p.agentSplitBps,
    brokerageFee: money(p.brokerageFeeMinor, p.currency),
    referralBps: p.referralBps,
  });
}

export function toThriftCommission(c: Calculation): InstanceType<typeof commission.Commission> {
  const b = c.breakdown;
  const m = (amountMinor: number) => money(amountMinor, c.currency);
  return new commission.Commission({
    id: c.id,
    transactionId: c.transactionId,
    propertyAddress: c.propertyAddress,
    agentId: c.agentId,
    agentName: c.agentName,
    planId: c.planId,
    planName: c.planName,
    breakdown: new commission.Breakdown({
      salePrice: m(b.salePriceMinor),
      rateBps: b.rateBps,
      gross: m(b.grossMinor),
      referralPayee: b.referralPayee,
      referralBps: b.plan.referralBps,
      referral: m(b.referralMinor),
      agentSplitBps: b.plan.agentSplitBps,
      agentShare: m(b.agentShareMinor),
      brokerageShare: m(b.brokerageShareMinor),
      brokerageFee: m(b.feeMinor), // the fee taken: at most the agent's share
      agentNet: m(b.agentNetMinor),
      brokerageTotal: m(b.brokerageTotalMinor),
    }),
    status: enumValue(commission.CommissionStatus, c.status),
    preparedBy: c.preparedBy,
    preparedAt: c.preparedAt,
    submittedAt: c.submittedAt,
    decidedBy: c.decidedBy,
    decidedAt: c.decidedAt,
    rejectionReason: c.rejectionReason,
    payouts: c.payouts.map(
      (p) =>
        new commission.Payout({
          id: p.id,
          payeeType: enumValue(commission.PayeeType, p.payeeType),
          payee: p.payee,
          amount: m(p.amountMinor),
          status: enumValue(commission.PayoutStatus, p.status),
          generatedAt: p.generatedAt,
          paidAt: p.paidAt,
          paidBy: p.paidBy,
        }),
    ),
  });
}

export function createHandler(version: string, ready: ReadyCheck | undefined, deps: Dependencies) {
  const { store, readTransaction, readOffer, logger } = deps;

  /** The exceptions the contract declares, for the rules' refusals. Anything else is logged and stays here. */
  const answer = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (err instanceof Refused) throw new common.Conflict({ message: err.message });
      if (err instanceof Missing) throw new common.NotFound({ message: err.message });
      // Ours, or transaction-go's and property-go's as reads.ts passes them on.
      if (err instanceof common.ValidationError || err instanceof common.NotFound || err instanceof common.Unavailable) throw err;
      logger?.error({ err: err instanceof Error ? { message: err.message, stack: err.stack } : String(err) }, "commission operation failed");
      throw new Error("internal error", { cause: err }); // Thrift sends only the message
    }
  };

  const change = (rc: RequestContext, transactionId: string, action: Action) =>
    answer(async () => toThriftCommission(await store.change(rc ?? {}, idKey(transactionId), action)));

  /** Steps (2)-(6) of calculate: the request is valid. */
  async function calculate(rc: RequestContext, req: CalculateRequest): Promise<Calculation> {
    // A repeat is answered from what is saved (ADR-005, ADR-014), even when transaction-go is down by now.
    const earlier = await store.replay(rc?.requestId ?? "");
    if (earlier) {
      if (earlier.transactionId !== idKey(req.transactionId)) throw new Refused(WORDS.requestIdUsed);
      return earlier.calculation;
    }
    const plan = await store.plan(idKey(req.planId));
    if (!plan) throw new Missing(WORDS.noPlan);
    const referralPayee = cleanText(req.referralPayee ?? undefined) || undefined;
    if (referralPayee && plan.referralBps === 0) throw invalid([{ field: "referralPayee", message: MESSAGES.noReferralFee }]);

    const sale = await readTransaction(rc, idKey(req.transactionId));
    if (!sale.closed) throw new Refused(WORDS.notClosed);
    if (!sale.offerId) throw new Refused(WORDS.noOffer);
    const offer = await readOffer(rc, sale.offerId);

    const terms = { agentSplitBps: plan.agentSplitBps, brokerageFeeMinor: plan.brokerageFeeMinor, referralBps: plan.referralBps };
    const input = { salePriceMinor: offer.amountMinor, rateBps: req.rateBps, plan: terms };
    const breakdown: Breakdown = { ...input, referralPayee, ...split({ ...input, referral: Boolean(referralPayee) }) };
    return store.calculate(rc ?? {}, {
      transactionId: sale.id,
      propertyAddress: sale.address,
      agentId: offer.agent.id,
      agentName: offer.agent.name,
      agentEmail: offer.agent.email.toLowerCase(),
      planId: plan.id,
      planName: plan.name,
      currency: offer.currency,
      breakdown,
    });
  }

  return {
    health: () => healthStatus(SERVICE_NAME, version, ready),

    listPlans: (_rc: RequestContext) => answer(async () => (await store.listPlans()).map(toThriftPlan)),

    createPlan: (rc: RequestContext, req: CreatePlanRequest) =>
      answer(async () => {
        const request = req ?? new commission.CreatePlanRequest();
        const plan = {
          name: request.name ?? "",
          agentSplitBps: request.agentSplitBps,
          brokerageFeeMinor: int64(request.brokerageFeeMinor),
          referralBps: request.referralBps,
        };
        const problems = checkPlan(plan);
        if (problems.length > 0) throw invalid(problems);
        const earlier = await store.planForRequest(rc?.requestId ?? "");
        if (earlier) return toThriftPlan(earlier);
        return toThriftPlan(await store.createPlan(rc ?? {}, { ...plan, name: cleanText(plan.name) }));
      }),

    getCommission: (rc: RequestContext, transactionId: string) =>
      answer(async () => {
        const current = await store.current(idKey(transactionId));
        const email = ownEmail(rc);
        const visible = current && (email === null || (email !== "" && current.agentEmail === email));
        return new commission.CommissionView({ commission: visible ? toThriftCommission(current) : undefined });
      }),

    listCommissions: (rc: RequestContext, filter: CommissionFilter, page: PageRequest) =>
      answer(async () => {
        const pageNo = page?.page ?? 1;
        const pageSize = page?.pageSize ?? 20;
        const wanted = filter?.status;
        const status = wanted == null ? undefined : enumName<CommissionStatus>(commission.CommissionStatus, wanted);
        const problems: FieldProblem[] = [];
        if (wanted != null && !status) problems.push({ field: "filter.status", message: "Choose a status." });
        if (!Number.isInteger(pageNo) || pageNo < 1) problems.push({ field: "page.page", message: "Must be 1 or more" });
        if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
          problems.push({ field: "page.pageSize", message: `Must be 1–${MAX_PAGE_SIZE}` });
        }
        if (problems.length > 0) throw invalid(problems);
        const email = ownEmail(rc);
        const { items, total } = email === "" ? { items: [], total: 0 } : await store.list({ status, agentEmail: email ?? undefined }, pageNo, pageSize);
        return new commission.CommissionPage({ items: items.map(toThriftCommission), page: new common.PageInfo({ page: pageNo, pageSize, total }) });
      }),

    calculate: (rc: RequestContext, req: CalculateRequest) =>
      answer(async () => {
        const request = req ?? new commission.CalculateRequest();
        const problems = checkCalculate({ planId: request.planId ?? "", rateBps: request.rateBps, referralPayee: request.referralPayee ?? undefined });
        if (problems.length > 0) throw invalid(problems);
        return toThriftCommission(await calculate(rc, request));
      }),

    submit: (rc: RequestContext, transactionId: string) => change(rc, transactionId, { kind: "submit" }),

    approve: (rc: RequestContext, transactionId: string) => change(rc, transactionId, { kind: "approve" }),

    reject: (rc: RequestContext, transactionId: string, reason: string) => {
      const problems = checkReason(reason ?? "");
      if (problems.length > 0) return Promise.reject(invalid(problems));
      return change(rc, transactionId, { kind: "reject", reason: cleanText(reason) });
    },

    generatePayouts: (rc: RequestContext, transactionId: string) => change(rc, transactionId, { kind: "generatePayouts" }),

    markPaid: (rc: RequestContext, transactionId: string, payoutId: string) => change(rc, transactionId, { kind: "markPaid", payoutId: idKey(payoutId) }),
  };
}
