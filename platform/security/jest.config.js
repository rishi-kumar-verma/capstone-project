import { jestConfig } from "../../jest.base.js";

// Authentication and authorization are critical logic: 90% (doc quality gate).
export default jestConfig({ lines: 90, exclude: ["src/index.ts"], integration: ["src/redis-refresh-store.ts"] });
