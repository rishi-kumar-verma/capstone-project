import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// WEB_PORT is the web server's host port in the repository root's .env (compose.yaml).
const { WEB_PORT = "8080" } = loadEnv("development", "../..", "WEB_");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // In dev the web server (BFF) runs in the compose stack; it owns the session cookie and talks to the gateway.
    proxy: { "/bff": `http://127.0.0.1:${WEB_PORT}` },
  },
  build: { sourcemap: true },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
    // Form tests type through user-event one keystroke at a time. Alone they take 1-2 s, but CI
    // runs every package's tests at once on 4 CPUs, where one took 5.7 s and hit the 5 s default.
    testTimeout: 15_000,
    // Recharts measures its container; jsdom has no layout, so charts get a fixed size in tests.
    css: false,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/main.tsx", "src/test-setup.ts", "src/test-utils.tsx"],
      thresholds: { lines: 80 },
    },
  },
});
