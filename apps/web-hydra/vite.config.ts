import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // In dev the BFF runs separately; it owns the session cookie and talks to the gateway.
    proxy: { "/bff": "http://127.0.0.1:8080" },
  },
  build: { sourcemap: true },
  test: {
    environment: "jsdom",
    setupFiles: ["src/test-setup.ts"],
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
