// Where the stack is, and the demo users' password. The password is never logged.
import { existsSync, readFileSync } from "node:fs";

/** A compose setting: from the environment, else from the repository root's .env (compose's own order). */
function setting(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const file = new URL("../../../.env", import.meta.url);
  if (!existsSync(file)) return undefined;
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1) || undefined;
}

export const STACK_URL = process.env.STACK_URL ?? `http://127.0.0.1:${setting("GATEWAY_PORT") ?? "8081"}`;
export const WEB_URL = process.env.WEB_URL ?? `http://127.0.0.1:${setting("WEB_PORT") ?? "8080"}`;
export const JAEGER_URL = process.env.JAEGER_URL ?? `http://127.0.0.1:${setting("JAEGER_PORT") ?? "16686"}`;

export function demoPassword(): string {
  const password = setting("DEMO_USER_PASSWORD");
  if (password) return password;
  throw new Error("Set DEMO_USER_PASSWORD or create .env at the repository root (cp .env.example .env)");
}
