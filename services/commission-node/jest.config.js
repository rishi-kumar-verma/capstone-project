import { jestConfig } from "../../jest.base.js";

export default jestConfig({
  exclude: ["src/main.ts"],
  integration: ["src/store.ts", "src/handler.ts"],
});
