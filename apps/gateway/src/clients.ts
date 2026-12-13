import {
  AgentOpsService,
  CommissionService,
  common,
  ComplianceService,
  deal,
  DealService,
  PartnerService,
} from "@brokerflow/contracts";
import { callThrift, type ServiceModule } from "@brokerflow/platform";
import type { GatewayConfig, ServiceName } from "./config.js";

type RequestContext = InstanceType<typeof common.RequestContext>;
type HealthStatus = InstanceType<typeof common.HealthStatus>;
type Deal = InstanceType<typeof deal.Deal>;

/** The calls the gateway makes; tests replace them with fakes. */
export interface ServiceClients {
  deal: {
    createDeal(rc: RequestContext, req: InstanceType<typeof deal.CreateDealRequest>): Promise<Deal>;
    getDeal(rc: RequestContext, dealId: string): Promise<Deal>;
    listDeals(
      rc: RequestContext,
      filter: InstanceType<typeof deal.DealFilter>,
      page: InstanceType<typeof common.PageRequest>,
    ): Promise<InstanceType<typeof deal.DealPage>>;
    completeMilestone(rc: RequestContext, req: InstanceType<typeof deal.CompleteMilestoneRequest>): Promise<Deal>;
  };
  health(service: ServiceName): Promise<HealthStatus>;
}

type HealthClient = { health(): Promise<HealthStatus> };

const MODULES: Record<ServiceName, ServiceModule<HealthClient>> = {
  "deal-orchestrator": DealService as never,
  "compliance-documents": ComplianceService as never,
  "partner-coordination": PartnerService as never,
  "commission-payout": CommissionService as never,
  "agent-office-ops": AgentOpsService as never,
};

type DealClient = InstanceType<typeof DealService.Client>;

export function createThriftClients(config: GatewayConfig): ServiceClients {
  const dealUrl = config.serviceUrls["deal-orchestrator"];
  const options = (rc: RequestContext) => ({ timeoutMs: config.timeoutMs, requestId: rc.requestId });
  const onDeal = <T>(rc: RequestContext, call: (c: DealClient) => Promise<T>) =>
    callThrift(DealService as ServiceModule<DealClient>, dealUrl, call, options(rc));

  return {
    deal: {
      createDeal: (rc, req) => onDeal(rc, (c) => c.createDeal(rc, req)),
      getDeal: (rc, id) => onDeal(rc, (c) => c.getDeal(rc, id)),
      listDeals: (rc, filter, page) => onDeal(rc, (c) => c.listDeals(rc, filter, page)),
      completeMilestone: (rc, req) => onDeal(rc, (c) => c.completeMilestone(rc, req)),
    },
    health: (service) =>
      callThrift(MODULES[service], config.serviceUrls[service], (c) => c.health(), {
        timeoutMs: Math.min(config.timeoutMs, 2000),
      }),
  };
}
