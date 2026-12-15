import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "cypress";

/** A compose setting: from the environment, else from the repository root's .env (compose's own order). */
function setting(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  const envFile = new URL("../../.env", import.meta.url);
  if (!existsSync(envFile)) return undefined;
  const line = readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1) || undefined;
}

export default defineConfig({
  e2e: {
    baseUrl: process.env.CYPRESS_BASE_URL ?? `http://127.0.0.1:${setting("WEB_PORT") ?? "8080"}`,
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
    DEMO_USER_PASSWORD: process.env.CYPRESS_DEMO_USER_PASSWORD ?? setting("DEMO_USER_PASSWORD"),
  },
});
