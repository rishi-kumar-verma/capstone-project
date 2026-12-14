import { jestConfig } from "../../jest.base.js";

// Tests only: nothing here is product code, so there is no coverage gate.
export default { ...jestConfig({ lines: 0 }), collectCoverage: false, testTimeout: 60_000 };
