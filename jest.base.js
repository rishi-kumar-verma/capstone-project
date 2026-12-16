// Shared Jest settings for every Node.js package (doc: Node.js unit tests use Jest).
// Jest runs in native ESM mode with ts-jest; package scripts set NODE_OPTIONS=--experimental-vm-modules.
//
//   lines        overall line-coverage threshold (doc quality gate: >= 80%)
//   critical     { "./src/auth/": 90 } per-path thresholds for critical logic (doc: >= 90%)
//   exclude      files never counted (entrypoints, test helpers)
//   integration  files whose tests need a container runtime; excluded only when SKIP_CONTAINER_TESTS=true
export function jestConfig({ lines = 80, critical = {}, exclude = [], integration = [] } = {}) {
  const skipContainers = process.env.SKIP_CONTAINER_TESTS === "true";
  const notCounted = [...exclude, ...(skipContainers ? integration : [])];
  return {
    testEnvironment: "node",
    extensionsToTreatAsEsm: [".ts"],
    // lint runs the type checker (tsc --noEmit); 151002 only says ts-jest prefers isolatedModules.
    transform: {
      "^.+\\.ts$": ["ts-jest", { useESM: true, tsconfig: "tsconfig.json", diagnostics: { ignoreCodes: [151002] } }],
    },
    // Sources import NodeNext-style ".js" specifiers; map them back to the .ts files.
    moduleNameMapper: { "^(\\.{1,2}/.*)\\.js$": "$1" },
    // No <rootDir>: in a checkout under a folder whose name starts with a dot (.claude/worktrees) on Windows, it matches nothing.
    testMatch: ["**/src/**/*.test.ts"],
    // Container-backed tests start Postgres or Redis; give them time on a cold image cache.
    testTimeout: 120_000,
    coverageProvider: "v8",
    collectCoverageFrom: ["src/**/*.ts", "!src/**/*.test.ts", ...notCounted.map((file) => `!${file}`)],
    coverageThreshold: {
      global: { lines },
      ...Object.fromEntries(Object.entries(critical).map(([path, min]) => [path, { lines: min }])),
    },
  };
}
