import { jestConfig } from "../../jest.base.js";

export default jestConfig({
  exclude: ["src/main.ts", "src/test-files.ts"],
  integration: ["src/storage.ts", "src/audit-store.ts", "src/file-store.ts"],
  // The compliance rules are critical logic: 90% (doc quality gate).
  critical: { "./src/domain/": 90 },
});
