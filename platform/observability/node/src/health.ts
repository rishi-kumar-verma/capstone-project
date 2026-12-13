import { common } from "@brokerflow/contracts";

export type ReadyCheck = () => Promise<void>;
/** Dependency checks by name, e.g. { database, documents }. */
export type ReadyChecks = Record<string, ReadyCheck>;

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function run(checks: ReadyChecks): Promise<[name: string, failure: string | undefined][]> {
  return Promise.all(
    Object.entries(checks).map(async ([name, check]): Promise<[string, string | undefined]> => {
      try {
        await check();
        return [name, undefined];
      } catch (err) {
        return [name, describeError(err)];
      }
    }),
  );
}

/** One ReadyCheck (for /readyz) that passes when every named check passes; the error names each failure. */
export function allReady(checks: ReadyChecks): ReadyCheck {
  return async () => {
    const failures = (await run(checks)).filter(([, failure]) => failure !== undefined);
    if (failures.length > 0) throw new Error(failures.map(([name, failure]) => `${name}: ${failure}`).join("; "));
  };
}

/**
 * HealthStatus returned by every service's Thrift health() call. A single check is reported as
 * `dependencies`; named checks are reported under their names. Any failure makes the state DOWN.
 */
export async function healthStatus(
  service: string,
  version: string,
  ready?: ReadyCheck | ReadyChecks,
): Promise<InstanceType<typeof common.HealthStatus>> {
  const status = new common.HealthStatus({
    service,
    version,
    state: common.HealthState.OK,
    checks: {},
  } as never);
  if (!ready) return status;
  for (const [name, failure] of await run(typeof ready === "function" ? { dependencies: ready } : ready)) {
    status.checks[name] = failure ?? "ok";
    if (failure !== undefined) status.state = common.HealthState.DOWN;
  }
  return status;
}
