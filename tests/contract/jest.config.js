import { jestConfig } from "../../jest.base.js";

const base = jestConfig();
// The conformance suite needs the running services; it runs only via `npm run test:conformance`.
export default process.env.CONFORMANCE === "true" ? base : { ...base, testPathIgnorePatterns: ["/node_modules/", "conformance"] };
