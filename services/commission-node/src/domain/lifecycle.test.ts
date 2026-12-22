import { describe, expect, it } from "@jest/globals";
import { split } from "./money.js";
import { decide, LABELS, Missing, Refused, type Action, type Calculation, type CommissionStatus, type Payout } from "./lifecycle.js";

const STANDARD = { agentSplitBps: 7000, brokerageFeeMinor: 39_500, referralBps: 2500 };
const FINANCE = "u-finance";
const BROKER = "u-broker";

const payout = (id: string, status: Payout["status"], payeeType: Payout["payeeType"] = "agent"): Payout => ({
  id,
  payeeType,
  payee: payeeType === "agent" ? "Riley Agent" : "Acme Referrals",
  amountMinor: payeeType === "agent" ? 748_000 : 375_000,
  status,
  generatedAt: "2027-02-16T10:00:00.000Z",
});

function calculation(status: CommissionStatus, over: Partial<Calculation> = {}, referral = true): Calculation {
  return {
    id: "c-1",
    transactionId: "t-1",
    propertyAddress: "12 Harbour St",
    agentId: "a-1",
    agentName: "Riley Agent",
    agentEmail: "riley@brokerflow.example",
    planId: "p-1",
    planName: "Standard 70/30",
    currency: "USD",
    breakdown: {
      salePriceMinor: 50_000_000,
      rateBps: 300,
      plan: STANDARD,
      referralPayee: referral ? "Acme Referrals" : undefined,
      ...split({ salePriceMinor: 50_000_000, rateBps: 300, plan: STANDARD, referral }),
    },
    status,
    preparedBy: FINANCE,
    preparedAt: "2027-02-16T09:00:00.000Z",
    payouts: [],
    ...over,
  };
}

const ALL: CommissionStatus[] = ["draft", "submitted", "approved", "rejected", "payouts_generated", "paid"];

/** What the rules threw: Refused becomes Conflict, Missing becomes NotFound. */
function refusal(run: () => unknown): { type: string; message: string } {
  try {
    run();
  } catch (err) {
    if (err instanceof Refused) return { type: "Refused", message: err.message };
    if (err instanceof Missing) return { type: "Missing", message: err.message };
    throw err;
  }
  throw new Error("expected the rules to refuse");
}
const conflict = (message: string) => ({ type: "Refused", message });
const missing = (message: string) => ({ type: "Missing", message });

describe("the words for each status", () => {
  it("label every status as the messages use it", () => {
    expect(LABELS).toEqual({
      draft: "a draft",
      submitted: "waiting for approval",
      approved: "approved",
      rejected: "rejected",
      payouts_generated: "approved with payouts generated",
      paid: "paid",
    });
  });
});

describe("calculate", () => {
  const calculate: Action = { kind: "calculate" };

  it("makes a new draft when the transaction has none, or only a rejected one", () => {
    expect(decide(calculate, undefined, FINANCE)).toEqual({ kind: "calculate" });
    expect(decide(calculate, calculation("rejected"), FINANCE)).toEqual({ kind: "calculate" });
  });

  it("replaces a draft", () => {
    expect(decide(calculate, calculation("draft", { id: "c-draft" }), FINANCE)).toEqual({ kind: "calculate", replaces: "c-draft" });
  });

  it.each(["submitted", "approved", "payouts_generated", "paid"] as const)("refuses once the commission is %s", (status) => {
    expect(refusal(() => decide(calculate, calculation(status), FINANCE))).toEqual(
      conflict("This commission is already submitted. Only a draft or a rejected commission can be calculated again."),
    );
  });
});

describe.each([
  ["submit", { kind: "submit" }],
  ["approve", { kind: "approve" }],
  ["reject", { kind: "reject", reason: "Wrong rate" }],
  ["generatePayouts", { kind: "generatePayouts" }],
  ["markPaid", { kind: "markPaid", payoutId: "po-1" }],
] as [string, Action][])("%s before the first calculation", (_name, action) => {
  it("answers that the transaction has no commission yet", () => {
    expect(refusal(() => decide(action, undefined, BROKER))).toEqual(missing("This transaction has no commission yet."));
  });
});

describe("submit", () => {
  const submit: Action = { kind: "submit" };

  it("submits a draft", () => {
    expect(decide(submit, calculation("draft"), FINANCE)).toEqual({ kind: "submit" });
  });

  it.each(["submitted", "approved", "payouts_generated", "paid"] as const)("changes nothing once %s", (status) => {
    expect(decide(submit, calculation(status), FINANCE)).toBe("unchanged");
  });

  it("refuses a rejected commission", () => {
    expect(refusal(() => decide(submit, calculation("rejected"), FINANCE))).toEqual(
      conflict("Only a draft can be submitted; this commission is rejected."),
    );
  });
});

describe.each([
  ["approve", { kind: "approve" }, { kind: "approve" }, ["approved", "payouts_generated", "paid"], "approved"],
  ["reject", { kind: "reject", reason: "Wrong rate" }, { kind: "reject", reason: "Wrong rate" }, ["rejected"], "rejected"],
] as [string, Action, unknown, CommissionStatus[], string][])("%s", (name, action, change, repeats, verb) => {
  it(`${name}s a commission waiting for approval`, () => {
    expect(decide(action, calculation("submitted"), BROKER)).toEqual(change);
  });

  it("refuses whoever prepared the commission", () => {
    expect(refusal(() => decide(action, calculation("submitted"), FINANCE))).toEqual(
      conflict("You prepared this commission, so someone else must approve or reject it."),
    );
  });

  it.each(repeats)("changes nothing once %s", (status) => {
    expect(decide(action, calculation(status), BROKER)).toBe("unchanged");
  });

  it.each(ALL.filter((s) => s !== "submitted" && !repeats.includes(s)))("refuses a commission that is %s", (status) => {
    expect(refusal(() => decide(action, calculation(status), BROKER))).toEqual(
      conflict(`Only a commission waiting for approval can be ${verb}; this commission is ${LABELS[status]}.`),
    );
  });
});

describe("generatePayouts", () => {
  const generate: Action = { kind: "generatePayouts" };

  it("pays the agent's net to the agent and the referral to its payee", () => {
    expect(decide(generate, calculation("approved"), FINANCE)).toEqual({
      kind: "generatePayouts",
      payouts: [
        { payeeType: "agent", payee: "Riley Agent", amountMinor: 748_000 },
        { payeeType: "referral", payee: "Acme Referrals", amountMinor: 375_000 },
      ],
      paid: false,
    });
  });

  it("leaves out a payout of zero", () => {
    expect(decide(generate, calculation("approved", {}, false), FINANCE)).toEqual({
      kind: "generatePayouts",
      payouts: [{ payeeType: "agent", payee: "Riley Agent", amountMinor: 1_010_500 }],
      paid: false,
    });
    const noAgentNet = calculation("approved");
    noAgentNet.breakdown = { ...noAgentNet.breakdown, agentNetMinor: 0 };
    expect(decide(generate, noAgentNet, FINANCE)).toEqual({
      kind: "generatePayouts",
      payouts: [{ payeeType: "referral", payee: "Acme Referrals", amountMinor: 375_000 }],
      paid: false,
    });
  });

  it("pays a commission at once when nothing is owed above zero", () => {
    // Standard 70/30, $20,000 at 2.5%, no referral: the $395 fee takes the agent's whole $350 share.
    const plan = STANDARD;
    const nothingOwed = calculation("approved", {}, false);
    nothingOwed.breakdown = { salePriceMinor: 2_000_000, rateBps: 250, plan, ...split({ salePriceMinor: 2_000_000, rateBps: 250, plan, referral: false }) };
    expect(nothingOwed.breakdown).toMatchObject({ grossMinor: 50_000, agentShareMinor: 35_000, feeMinor: 35_000, agentNetMinor: 0, referralMinor: 0 });
    expect(decide(generate, nothingOwed, FINANCE)).toEqual({ kind: "generatePayouts", payouts: [], paid: true });
    expect(decide(generate, { ...nothingOwed, status: "paid" }, FINANCE)).toBe("unchanged");
  });

  it.each(["payouts_generated", "paid"] as const)("changes nothing once %s", (status) => {
    expect(decide(generate, calculation(status), FINANCE)).toBe("unchanged");
  });

  it.each(["draft", "submitted", "rejected"] as const)("refuses a commission that is %s", (status) => {
    expect(refusal(() => decide(generate, calculation(status), FINANCE))).toEqual(
      conflict(`Payouts can be generated only for an approved commission; this commission is ${LABELS[status]}.`),
    );
  });
});

describe("markPaid", () => {
  const pay = (payoutId: string): Action => ({ kind: "markPaid", payoutId });
  const generated = (...payouts: Payout[]) => calculation("payouts_generated", { payouts });

  it("pays one payout; the commission is paid with the last one", () => {
    const both = generated(payout("po-1", "generated"), payout("po-2", "generated", "referral"));
    expect(decide(pay("po-1"), both, FINANCE)).toEqual({ kind: "markPaid", payoutId: "po-1", paid: false });
    const one = generated(payout("po-1", "paid"), payout("po-2", "generated", "referral"));
    expect(decide(pay("po-2"), one, FINANCE)).toEqual({ kind: "markPaid", payoutId: "po-2", paid: true });
  });

  it("changes nothing for a payout already paid, also once the commission is paid", () => {
    expect(decide(pay("po-1"), generated(payout("po-1", "paid"), payout("po-2", "generated", "referral")), FINANCE)).toBe("unchanged");
    expect(decide(pay("po-1"), calculation("paid", { payouts: [payout("po-1", "paid")] }), FINANCE)).toBe("unchanged");
  });

  it("answers NotFound for a payout the commission doesn't have", () => {
    for (const current of [generated(payout("po-1", "generated")), calculation("paid", { payouts: [payout("po-1", "paid")] })]) {
      expect(refusal(() => decide(pay("po-9"), current, FINANCE))).toEqual(missing("Payout not found."));
    }
  });

  it.each(["draft", "submitted", "approved", "rejected"] as const)("refuses a commission that is %s", (status) => {
    expect(refusal(() => decide(pay("po-1"), calculation(status), FINANCE))).toEqual(
      conflict(`Payouts can be marked paid only after they are generated; this commission is ${LABELS[status]}.`),
    );
  });
});
