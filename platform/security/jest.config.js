// Jest in native ESM mode (run with NODE_OPTIONS=--experimental-vm-modules; see package.json).
/** @type {import('jest').Config} */
export default {
  testEnvironment: "node",
  extensionsToTreatAsEsm: [".ts"],
  transform: { "^.+\\.ts$": ["ts-jest", { useESM: true, tsconfig: "tsconfig.json" }] },
  // Source imports use NodeNext-style ".js" specifiers; map them back to the .ts files.
  moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
  coverageProvider: "v8",
  collectCoverageFrom: ["src/**/*.ts", "!src/**/*.test.ts", "!src/index.ts"],
  // Critical logic (doc quality gate): authentication and authorization.
  coverageThreshold: { global: { lines: 90 } },
};
