import type { AgentFilter, Agent as AgentDto, LicenseInput, OnboardAgentRequest, Office as OfficeDto } from "@brokerflow/api-contracts";
import { backoffice } from "@brokerflow/contracts";
import { enumName, enumValue, optional } from "./common.js";

export function toOfficeDto(o: InstanceType<typeof backoffice.Office>): OfficeDto {
  return { id: o.id, name: o.name, region: o.region };
}

export function toAgentDto(a: InstanceType<typeof backoffice.Agent>): AgentDto {
  const l = a.license;
  return {
    id: a.id,
    name: a.name,
    email: a.email,
    office: toOfficeDto(a.office),
    status: enumName(backoffice.AgentStatus, a.status),
    license: optional({
      state: l.state,
      number: l.number,
      expiresOn: l.expiresOn,
      status: enumName(backoffice.LicenseStatus, l.status),
      decidedBy: l.decidedBy,
      decidedAt: l.decidedAt,
      rejectionReason: l.rejectionReason,
    }) as AgentDto["license"],
    createdAt: a.createdAt,
    mayList: a.mayList,
  };
}

export function toThriftLicense(l: LicenseInput): InstanceType<typeof backoffice.LicenseInput> {
  return new backoffice.LicenseInput({ state: l.state, number: l.number, expiresOn: l.expiresOn });
}

export function toThriftOnboard(body: OnboardAgentRequest): InstanceType<typeof backoffice.OnboardAgentRequest> {
  return new backoffice.OnboardAgentRequest({
    name: body.name,
    email: body.email,
    officeId: body.officeId,
    license: toThriftLicense(body.license),
  });
}

export function toThriftAgentFilter(f: AgentFilter): InstanceType<typeof backoffice.AgentFilter> {
  const filter = new backoffice.AgentFilter();
  if (f.status) filter.status = enumValue(backoffice.AgentStatus, f.status);
  if (f.q) filter.query = f.q;
  return filter;
}
