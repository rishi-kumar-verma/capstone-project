import { assertNoDevSecrets } from "@brokerflow/security";

export const SERVICE_NAMES = [
  "transaction-go",
  "compliance-node",
  "partner-python",
  "commission-node",
  "backoffice-go",
  "property-go",
] as const;
export type ServiceName = (typeof SERVICE_NAMES)[number];

export interface Experiment {
  name: string;
  variants: string[];
}

export interface GatewayConfig {
  port: number;
  version: string;
  /** "production" turns on the dev-secret guard and requires Redis. */
  appEnv: string;
  jwtSecret: string;
  demoPassword: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  /** Refresh tokens live here; without it they are kept in memory (development only). */
  redisUrl?: string;
  timeoutMs: number;
  /** For a call that carries a document's bytes. */
  fileTimeoutMs: number;
  serviceUrls: Record<ServiceName, string>;
  experiments: Experiment[];
}

const DEFAULT_PORTS: Record<ServiceName, number> = {
  "transaction-go": 9101,
  "compliance-node": 9102,
  "partner-python": 9103,
  "commission-node": 9104,
  "backoffice-go": 9105,
  "property-go": 9106,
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
  assertNoDevSecrets(env, ["JWT_SECRET", "DEMO_USER_PASSWORD"]);
  const appEnv = env.APP_ENV ?? "development";
  if (appEnv === "production" && !env.REDIS_URL) throw new Error("REDIS_URL must be set in production");

  const serviceUrls = {} as Record<ServiceName, string>;
  for (const name of Object.keys(DEFAULT_PORTS) as ServiceName[]) {
    const key = `${name.toUpperCase().replaceAll("-", "_")}_URL`;
    serviceUrls[name] = env[key] ?? `http://${name}:${DEFAULT_PORTS[name]}/thrift`;
  }

  return {
    port: int(env, "PORT", 8081),
    version: env.SERVICE_VERSION ?? "dev",
    appEnv,
    jwtSecret,
    demoPassword,
    accessTokenTtlSeconds: int(env, "ACCESS_TOKEN_TTL", 15 * 60),
    refreshTokenTtlSeconds: int(env, "REFRESH_TOKEN_TTL", 8 * 60 * 60),
    redisUrl: env.REDIS_URL || undefined,
    timeoutMs: int(env, "SERVICE_TIMEOUT_MS", 5000),
    fileTimeoutMs: int(env, "SERVICE_FILE_TIMEOUT_MS", 25_000),
    serviceUrls,
    experiments: env.EXPERIMENTS_JSON ? (JSON.parse(env.EXPERIMENTS_JSON) as Experiment[]) : DEFAULT_EXPERIMENTS,
  };
}
