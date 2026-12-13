import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Flags = Record<string, boolean>;

export interface BffConfig {
  port: number;
  version: string;
  gatewayUrl: string;
  gatewayTimeoutMs: number;
  sessionKeys: string[];
  sessionTtlMs: number;
  secureCookies: boolean;
  webDist?: string;
  flags: Flags;
}

type Env = Record<string, string | undefined>;

const DEFAULT_FLAGS_FILE = fileURLToPath(new URL("../flags.json", import.meta.url));

function loadFlags(env: Env): Flags {
  const base = JSON.parse(readFileSync(env.FLAGS_FILE ?? DEFAULT_FLAGS_FILE, "utf8")) as Flags;
  const overrides = env.FLAGS_JSON ? (JSON.parse(env.FLAGS_JSON) as Flags) : {};
  return { ...base, ...overrides };
}

export function loadConfig(env: Env = process.env): BffConfig {
  const secret = env.SESSION_SECRET ?? "";
  if (secret.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return {
    port: Number.parseInt(env.PORT ?? "8080", 10),
    version: env.DD_VERSION ?? "dev",
    gatewayUrl: (env.GATEWAY_URL ?? "http://gateway:8081").replace(/\/$/, ""),
    gatewayTimeoutMs: Number.parseInt(env.GATEWAY_TIMEOUT_MS ?? "10000", 10),
    sessionKeys: [secret],
    sessionTtlMs: Number.parseInt(env.SESSION_TTL_MS ?? String(8 * 60 * 60 * 1000), 10),
    secureCookies: env.COOKIE_SECURE === "true",
    webDist: env.WEB_DIST,
    flags: loadFlags(env),
  };
}
