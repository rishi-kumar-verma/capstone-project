import { jestConfig } from "../../../jest.base.js";

export default jestConfig({ exclude: ["src/register.ts", "src/testing.ts"], integration: ["src/db.ts"] });
