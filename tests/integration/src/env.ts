// Where the stack is, and the demo users' password. The password is never logged.
import { existsSync, readFileSync } from "node:fs";

export const STACK_URL = process.env.STACK_URL ?? "http://127.0.0.1:8081";
export const WEB_URL = process.env.WEB_URL ?? "http://127.0.0.1:8080";
export const JAEGER_URL = process.env.JAEGER_URL ?? "http://127.0.0.1:16686";

/** DEMO_USER_PASSWORD from the environment, else from the repository root's .env. */
export function demoPassword(): string {
  if (process.env.DEMO_USER_PASSWORD) return process.env.DEMO_USER_PASSWORD;
  const file = new URL("../../../.env", import.meta.url);
  if (existsSync(file)) {
    const line = readFileSync(file, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("DEMO_USER_PASSWORD="));
    if (line) return line.slice("DEMO_USER_PASSWORD=".length);
  }
  throw new Error("Set DEMO_USER_PASSWORD or create .env at the repository root (cp .env.example .env)");
}
