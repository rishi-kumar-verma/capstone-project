# ADR-014: Commission and payouts

- **Status:** Accepted
- **Date:** 2026-12-22

## Context

When a sale closes, its commission is shared between the listing agent, the brokerage and, sometimes, whoever
referred the buyer. The facts live elsewhere: the closed sale in transaction-go, and the accepted offer with its
listing in property-go. The listing holds its agent's id, name and email. Finance works out the money, and a
managing broker must check it before anything is paid. No bank is connected.

## Decision

- **commission-node owns plans, commissions and payouts,** in its own schema, `commission`.
- **It reads the other services when Finance calculates.** It asks transaction-go for the sale and property-go
  for the accepted offer with its listing. Each call has 2 seconds, as in ADR-010. The breakdown is saved with
  the commission, so a later change elsewhere never changes a commission once worked out.
- **Only a closed sale that was opened from an offer has a commission.** Otherwise the refusal is "Commission can
  be worked out only after the sale closes." or "This transaction wasn't opened from an offer, so it has no sale
  price."
- **The money rules.** Amounts are whole cents in the offer's currency. Percentages are basis points, and each
  one is rounded half up to the cent.
  1. Gross = the sale price × the rate Finance types for the deal (0.01% to 10%).
  2. Referral = the gross × the plan's referral fee, only when Finance names who referred the buyer.
  3. The rest is split by the plan: the agent's share, and the brokerage's share.
  4. The plan's brokerage fee comes out of the agent's share, never more than that share.

  The brokerage takes any remainder, so referral + agent net + brokerage = gross, to the cent. Example: a
  $500,000 sale at 3% on Standard 70/30, with a referral: gross $15,000; referral $3,750; agent $7,875 less the
  $395 fee = $7,480; brokerage $3,375 + $395 = $3,770.
- **Plans.** Two are seeded: Standard 70/30 (fee $395, referral 25%) and Senior 80/20 (fee $295, referral 25%).
  The managing broker adds more. A plan can't be changed, and each commission keeps its own copy of the terms.
- **Statuses and maker-checker.** Draft → Waiting for approval → Approved → Payouts generated → Paid, or Waiting
  for approval → Rejected.
  - Finance calculates, recalculates a draft, submits, generates payouts and marks them paid.
  - The managing broker approves, or rejects with a reason. A rejected commission stays as history, and Finance
    calculates again.
  - Whoever prepared a commission can't approve or reject it: "You prepared this commission, so someone else must
    approve or reject it."
  - A deal has at most one commission that isn't rejected.
- **Payouts are a mock.** Generating them makes one payout for the agent's net and one for the referral, if any.
  An amount of zero gets no payout, and when nothing is owed at all the commission is Paid at once. Marking one paid
  records who and when; no money moves. When every payout is paid, the commission is Paid.
- **Who can do what.**

  | Permission | Roles |
  |---|---|
  | `commission:read` | finance, managing broker, admin: all; agent: deals whose listing agent's email is theirs |
  | `commission:prepare` | finance |
  | `commission:approve` | managing broker |
  | `commission:plans` | managing broker |

- **Repeats are safe.** A repeated calculate or add-plan request with the same request id changes nothing and
  returns the first answer (ADR-005). If a later calculation replaced that draft, it returns the commission as it is
  now. Asking for a step that is already done changes nothing and records nothing.
- **Every change is in the audit trail.** `commission.calculate`, `commission.submit`, `commission.approve`,
  `commission.reject`, `payout.generate` and `payout.pay` name the transaction, so they show in its Activity;
  `plan.create` names the plan. The six transaction events carry only ids in their details, never an amount, a rate,
  a plan or a payee, because a deal's Activity is open to everyone who can read the deal. commission-node writes each event to its own outbox in the same database
  transaction as the change, and a relay hands it to compliance-node (ADR-009). The Node kit gains that outbox
  here, as the Go and Python kits have.

## Alternatives considered

- **Events when a sale closes.** There is no message broker, and a copy can be out of date (as in ADR-013).
- **Work out the commission each time it is shown.** A later change to the offer would change a commission that
  was already approved or paid.
- **A rate fixed in each plan.** Deals differ, so Finance types the rate per deal.

## Consequences

- Calculating needs transaction-go and property-go to be up. The later steps need only commission-node.
- There are no yearly caps: they need yearly totals per agent.
- A mistaken plan stays in the list: plans can be added, not edited or retired.
- A transaction typed in without an offer gets no commission.
- An agent renamed after the listing was made shows the old name: the name comes from the listing.
- A zero payout leaves no row.
