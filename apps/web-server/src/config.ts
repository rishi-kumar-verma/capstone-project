import { readFileSync } from "node:fs";
import { assertNoDevSecrets } from "@brokerflow/security";
import { fileURLToPath } from "node:url";

export type Flags = Record<string, boolean>;

export interface BffConfig {
  port: number;
  version: string;
  gatewayUrl: string;
  gatewayTimeoutMs: number;
  /** For a request that carries a document's bytes. */
  gatewayFileTimeoutMs: number;
  /** "production" turns on the dev-secret guard and requires Redis. */
  appEnv: string;
  sessionKeys: string[];
  /** Sessions end after this long without a request (rolling). */
  sessionIdleMs: number;
  /** Sessions end this long after sign-in, whatever the activity. */
  sessionAbsoluteMs: number;
  /** Sessions live here; without it they are kept in memory (development only). */
  redisUrl?: string;
  secureCookies: boolean;
  webDist?: string;
  flags: Flags;
}

type Env = Record<string, string | undefined>;

const DEFAULT_FLAGS_FILE = fileURLToPath(new URL("../flags.json", import.meta.url));

function loadFlags(env: Env): Flags {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- FLAGS_FILE is operator configuration, not request data
  const base = JSON.parse(readFileSync(env.FLAGS_FILE ?? DEFAULT_FLAGS_FILE, "utf8")) as Flags;
  const overrides = env.FLAGS_JSON ? (JSON.parse(env.FLAGS_JSON) as Flags) : {};
  return { ...base, ...overrides };
}

export function loadConfig(env: Env = process.env): BffConfig {
  const secret = env.SESSION_SECRET ?? "";
  if (secret.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  assertNoDevSecrets(env, ["SESSION_SECRET"]);
  const appEnv = env.APP_ENV ?? "development";
  if (appEnv === "production" && !env.REDIS_URL) throw new Error("REDIS_URL must be set in production");
  return {
    port: Number.parseInt(env.PORT ?? "8080", 10),
    version: env.SERVICE_VERSION ?? "dev",
    gatewayUrl: (env.GATEWAY_URL ?? "http://gateway:8081").replace(/\/$/, ""),
    gatewayTimeoutMs: Number.parseInt(env.GATEWAY_TIMEOUT_MS ?? "10000", 10),
    gatewayFileTimeoutMs: Number.parseInt(env.GATEWAY_FILE_TIMEOUT_MS ?? "30000", 10),
    appEnv,
    sessionKeys: [secret],
    sessionIdleMs: Number.parseInt(env.SESSION_IDLE_MS ?? String(30 * 60 * 1000), 10),
    sessionAbsoluteMs: Number.parseInt(env.SESSION_ABSOLUTE_MS ?? String(8 * 60 * 60 * 1000), 10),
    redisUrl: env.REDIS_URL || undefined,
    secureCookies: env.COOKIE_SECURE === "true",
    webDist: env.WEB_DIST,
    flags: loadFlags(env),
  };
}
