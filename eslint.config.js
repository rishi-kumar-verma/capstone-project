import js from "@eslint/js";
import security from "eslint-plugin-security";
import tseslint from "typescript-eslint";

// Every eslint-plugin-security rule fails the lint (doc quality gate). Findings are fixed; a suppression
// carries a one-line reason.
const securityRules = Object.fromEntries(Object.keys(security.rules).map((rule) => [`security/${rule}`, "error"]));

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/coverage/**",
      "**/gen/**",
      "**/node_modules/**",
      "**/.venv/**",
      "contracts/node/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { security },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      ...securityRules,
      // Flags every obj[key]. TypeScript already limits these keys to known unions; lookups keyed by
      // request or token data use Object.hasOwn or a Map instead (see scopeFor in platform/security).
      "security/detect-object-injection": "off",
    },
  },
  {
    // Tests, test harnesses and build tools read repository files and fixtures, never request data.
    files: ["**/*.test.ts", "**/*.test.tsx", "**/*.test.mjs", "**/test-*.ts", "**/test-utils.tsx", "**/testing.ts", "tests/**", "tools/**"],
    rules: {
      "security/detect-non-literal-fs-filename": "off",
      "security/detect-non-literal-regexp": "off",
      "security/detect-possible-timing-attacks": "off",
    },
  },
  {
    // Node scripts outside the TypeScript packages (npm run lint:tools).
    files: ["**/*.mjs", "*.js", "**/jest.config.js"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        structuredClone: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        setTimeout: "readonly",
      },
    },
  },
);
