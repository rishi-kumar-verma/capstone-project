import { describe, expect, test } from "@jest/globals";
import { z } from "zod";
import { ApiErrorBody, toFieldErrors } from "./errors.js";
import { SystemHealth } from "./system.js";

describe("toFieldErrors", () => {
  test("uses dotted paths, and 'body' for errors on the whole object", () => {
    const schema = z
      .object({ parties: z.array(z.object({ email: z.email() })) })
      .refine((v) => v.parties.length > 0, { message: "whole thing is wrong" });
    const result = schema.safeParse({ parties: [{ email: "ok@example.com" }, { email: "bad" }] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(toFieldErrors(result.error)).toEqual([{ field: "parties.1.email", message: expect.any(String) }]);
    }
    const whole = schema.safeParse({ parties: [] });
    if (!whole.success) expect(toFieldErrors(whole.error)).toEqual([{ field: "body", message: "whole thing is wrong" }]);
  });
});

describe("ApiErrorBody and SystemHealth", () => {
  test("error envelope", () => {
    const body = { error: { code: "validation_failed", message: "Request body is invalid", fields: [{ field: "office", message: "Required" }] }, requestId: "r-1" };
    expect(ApiErrorBody.parse(body)).toEqual(body);
    expect(ApiErrorBody.safeParse({ error: { code: "x" } }).success).toBe(false);
  });

  test("system health", () => {
    const health = {
      gateway: { state: "ok", version: "1.0" },
      services: [
        { name: "transaction-go", state: "ok", version: "1.0", checks: { database: "ok" } },
        { name: "partner-python", state: "down", version: null, checks: { error: "unreachable" } },
      ],
    };
    expect(SystemHealth.parse(health)).toEqual(health);
    expect(SystemHealth.safeParse({ ...health, gateway: { state: "fine", version: "1" } }).success).toBe(false);
  });
});
