import { jestConfig } from "../../../jest.base.js";

export default jestConfig({ exclude: ["src/tracing.ts", "src/testing.ts"], integration: ["src/db.ts"] });
