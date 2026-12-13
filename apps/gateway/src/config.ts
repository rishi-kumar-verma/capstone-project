export const SERVICE_NAMES = [
  "deal-orchestrator",
  "compliance-documents",
  "partner-coordination",
  "commission-payout",
  "agent-office-ops",
] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

export interface Experiment {
  name: string;
  variants: string[];
}

export interface GatewayConfig {
  port: number;
  version: string;
  jwtSecret: string;
  demoPassword: string;
  tokenTtlSeconds: number;
  timeoutMs: number;
  serviceUrls: Record<ServiceName, string>;
  experiments: Experiment[];
}

const DEFAULT_PORTS: Record<ServiceName, number> = {
  "deal-orchestrator": 9101,
  "compliance-documents": 9102,
  "partner-coordination": 9103,
  "commission-payout": 9104,
  "agent-office-ops": 9105,
};

const DEFAULT_EXPERIMENTS: Experiment[] = [{ name: "timeline-layout", variants: ["control", "compact"] }];

type Env = Record<string, string | undefined>;

function int(env: Env, key: string, fallback: number): number {
  const n = Number.parseInt(env[key] ?? "", 10);
  return Number.isNaN(n) ? fallback : n;
}

/** Reads gateway settings from the environment. Secrets are required; everything else has a local default. */
export function loadConfig(env: Env = process.env): GatewayConfig {
  const jwtSecret = env.JWT_SECRET ?? "";
  if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters");
  const demoPassword = env.DEMO_USER_PASSWORD ?? "";
  if (!demoPassword) throw new Error("DEMO_USER_PASSWORD must be set");

  const serviceUrls = {} as Record<ServiceName, string>;
  for (const name of Object.keys(DEFAULT_PORTS) as ServiceName[]) {
    const key = `${name.toUpperCase().replaceAll("-", "_")}_URL`;
    serviceUrls[name] = env[key] ?? `http://${name}:${DEFAULT_PORTS[name]}/thrift`;
  }

  return {
    port: int(env, "PORT", 8081),
    version: env.DD_VERSION ?? "dev",
    jwtSecret,
    demoPassword,
    tokenTtlSeconds: int(env, "TOKEN_TTL_SECONDS", 8 * 60 * 60),
    timeoutMs: int(env, "SERVICE_TIMEOUT_MS", 5000),
    serviceUrls,
    experiments: env.EXPERIMENTS_JSON ? (JSON.parse(env.EXPERIMENTS_JSON) as Experiment[]) : DEFAULT_EXPERIMENTS,
  };
}
