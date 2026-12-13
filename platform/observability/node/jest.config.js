import { jestConfig } from "../../../jest.base.js";

export default jestConfig({ exclude: ["src/register.ts", "src/testing.ts", "src/healthcheck.ts"], integration: ["src/db.ts"] });
