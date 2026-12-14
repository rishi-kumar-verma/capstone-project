import { jestConfig } from "../../jest.base.js";

// Authentication is critical logic: 90% (doc quality gate).
export default jestConfig({ exclude: ["src/main.ts", "src/test-helpers.ts"], critical: { "./src/auth/": 90 } });
