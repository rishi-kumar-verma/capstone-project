import { jestConfig } from "../../jest.base.js";

export default jestConfig({ exclude: ["src/main.ts"], integration: ["src/storage.ts", "src/audit-store.ts"] });
