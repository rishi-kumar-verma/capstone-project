import { describe, expect, test } from "@jest/globals";
import { assertNoDevSecrets } from "./dev-secrets.js";

describe("assertNoDevSecrets", () => {
  test("allows dev-only values outside production", () => {
    expect(() => assertNoDevSecrets({ APP_ENV: "development", JWT_SECRET: "dev-only-x" }, ["JWT_SECRET"])).not.toThrow();
    expect(() => assertNoDevSecrets({ JWT_SECRET: "dev-only-x" }, ["JWT_SECRET"])).not.toThrow();
  });

  test("refuses dev-only values in production and names the variables, not the values", () => {
    const env = { APP_ENV: "production", JWT_SECRET: "dev-only-jwt", DEMO_USER_PASSWORD: "dev-only-pw", OTHER: "fine" };
    let message = "";
    try {
      assertNoDevSecrets(env, ["JWT_SECRET", "DEMO_USER_PASSWORD", "OTHER"]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("JWT_SECRET, DEMO_USER_PASSWORD");
    expect(message).not.toContain("dev-only-jwt");
    expect(message).not.toContain("OTHER");
  });

  test("passes in production with real values", () => {
    expect(() => assertNoDevSecrets({ APP_ENV: "production", JWT_SECRET: "a-real-secret" }, ["JWT_SECRET"])).not.toThrow();
  });
});
