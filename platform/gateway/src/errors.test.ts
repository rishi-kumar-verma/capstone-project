import { describe, expect, test } from "@jest/globals";
import { common } from "@brokerflow/contracts";
import { toErrorResponse } from "./errors.js";

describe("toErrorResponse", () => {
  test("a service that could not reach another answers 503, naming it", () => {
    const err = new common.Unavailable({ message: "backoffice-go did not answer", dependency: "backoffice-go" });
    expect(toErrorResponse(err)).toEqual({
      status: 503,
      body: { code: "service_unavailable", message: "Can't reach backoffice-go right now. Try again." },
    });
  });

  test("a conflict answers 409 with the service's reason", () => {
    expect(toErrorResponse(new common.Conflict({ message: "This listing is not active." }))).toEqual({
      status: 409,
      body: { code: "conflict", message: "This listing is not active." },
    });
  });
});
