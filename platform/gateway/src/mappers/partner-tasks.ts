import type { PartnerTask as PartnerTaskDto, PartnerTaskPage } from "@brokerflow/api-contracts";
import { partner } from "@brokerflow/contracts";
import { enumName, optional, toPageInfo } from "./common.js";

export function toPartnerTaskDto(t: InstanceType<typeof partner.PartnerTask>): PartnerTaskDto {
  return {
    id: t.id,
    transactionId: t.transactionId,
    address: t.address,
    partnerType: enumName(partner.PartnerType, t.partnerType),
    title: t.title,
    company: t.company,
    slaHours: t.slaHours,
    dueAt: t.dueAt,
    status: enumName(partner.TaskStatus, t.status),
    health: enumName(partner.TaskHealth, t.health),
    createdAt: t.createdAt,
    history: t.history.map((c) =>
      optional({ status: enumName(partner.TaskStatus, c.status), note: c.note, recordedBy: c.recordedBy, recordedAt: c.recordedAt }),
    ) as PartnerTaskDto["history"],
  };
}

export function toTaskPageDto(page: InstanceType<typeof partner.TaskPage>): PartnerTaskPage {
  return { items: page.items.map(toPartnerTaskDto), page: toPageInfo(page.page) };
}
