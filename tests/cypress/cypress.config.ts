import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "cypress";

/** Reads DEMO_USER_PASSWORD from the repository root's .env unless CYPRESS_DEMO_USER_PASSWORD is set. */
function demoPassword(): string | undefined {
  if (process.env.CYPRESS_DEMO_USER_PASSWORD) return process.env.CYPRESS_DEMO_USER_PASSWORD;
  const envFile = new URL("../../.env", import.meta.url);
  if (!existsSync(envFile)) return undefined;
  const line = readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("DEMO_USER_PASSWORD="));
  return line?.slice("DEMO_USER_PASSWORD=".length);
}

export default defineConfig({
  e2e: {
    baseUrl: process.env.CYPRESS_BASE_URL ?? "http://127.0.0.1:8080",
    specPattern: "cypress/e2e/**/*.cy.ts",
    supportFile: "cypress/support/e2e.ts",
    video: false,
    screenshotOnRunFailure: true,
    defaultCommandTimeout: 8000,
    // A desktop screen: the sidebar is always shown from 1024px (navigation.cy.ts checks phones).
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  env: {
    DEMO_USER_PASSWORD: demoPassword(),
  },
});
