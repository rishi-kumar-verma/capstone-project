import { common } from "@brokerflow/contracts";

export type ReadyCheck = () => Promise<void>;

/** HealthStatus returned by every service's Thrift health() call. */
export async function healthStatus(
  service: string,
  version: string,
  ready?: ReadyCheck,
): Promise<InstanceType<typeof common.HealthStatus>> {
  const status = new common.HealthStatus({
    service,
    version,
    state: common.HealthState.OK,
    checks: {},
  } as never);
  if (!ready) return status;
  try {
    await ready();
    status.checks["dependencies"] = "ok";
  } catch (err) {
    status.state = common.HealthState.DOWN;
    status.checks["dependencies"] = err instanceof Error ? err.message : String(err);
  }
  return status;
}
