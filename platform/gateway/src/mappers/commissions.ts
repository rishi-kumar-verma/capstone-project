import type { Commission as CommissionDto, CommissionPage, CommissionPlan as CommissionPlanDto } from "@brokerflow/api-contracts";
import { commission } from "@brokerflow/contracts";
import { enumName, optional, toPageInfo } from "./common.js";
import { toDollars } from "./listings.js";

export function toPlanDto(p: InstanceType<typeof commission.CommissionPlan>): CommissionPlanDto {
  return { id: p.id, name: p.name, agentSplitBps: p.agentSplitBps, brokerageFee: toDollars(p.brokerageFee), referralBps: p.referralBps };
}

export function toCommissionDto(c: InstanceType<typeof commission.Commission>): CommissionDto {
  const b = c.breakdown;
  return optional({
    id: c.id,
    transactionId: c.transactionId,
    propertyAddress: c.propertyAddress,
    agentId: c.agentId,
    agentName: c.agentName,
    planId: c.planId,
    planName: c.planName,
    breakdown: optional({
      currency: b.gross.currency,
      salePrice: toDollars(b.salePrice),
      rateBps: b.rateBps,
      gross: toDollars(b.gross),
      referralPayee: b.referralPayee,
      referralBps: b.referralBps,
      referral: toDollars(b.referral),
      agentSplitBps: b.agentSplitBps,
      agentShare: toDollars(b.agentShare),
      brokerageShare: toDollars(b.brokerageShare),
      brokerageFee: toDollars(b.brokerageFee),
      agentNet: toDollars(b.agentNet),
      brokerageTotal: toDollars(b.brokerageTotal),
    }),
    status: enumName(commission.CommissionStatus, c.status),
    preparedBy: c.preparedBy,
    preparedAt: c.preparedAt,
    submittedAt: c.submittedAt,
    decidedBy: c.decidedBy,
    decidedAt: c.decidedAt,
    rejectionReason: c.rejectionReason,
    payouts: c.payouts.map((p) =>
      optional({
        id: p.id,
        payeeType: enumName(commission.PayeeType, p.payeeType),
        payee: p.payee,
        amount: toDollars(p.amount),
        status: enumName(commission.PayoutStatus, p.status),
        generatedAt: p.generatedAt,
        paidAt: p.paidAt,
        paidBy: p.paidBy,
      }),
    ),
  }) as CommissionDto;
}

export function toCommissionPageDto(page: InstanceType<typeof commission.CommissionPage>): CommissionPage {
  return { items: page.items.map(toCommissionDto), page: toPageInfo(page.page) };
}
