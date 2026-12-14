import { describe, expect, test } from "@jest/globals";
import { Agent, AgentFilter, LicenseInput, OnboardAgentRequest, RejectLicenseRequest } from "./agents.js";
import { toFieldErrors } from "./errors.js";

const valid = {
  name: "  Riley Agent ",
  email: " agent@brokerflow.example ",
  officeId: "00000000-0000-4000-8000-000000000001",
  license: { state: "tx", number: " TX-0612345 ", expiresOn: "2028-06-30" },
};

const fieldsOf = (schema: { safeParse: (v: unknown) => { success: boolean; error?: unknown } }, input: unknown) => {
  const result = schema.safeParse(input);
  return result.success ? {} : Object.fromEntries(toFieldErrors(result.error as never).map((f) => [f.field, f.message]));
};

describe("OnboardAgentRequest", () => {
  test("accepts a valid request, trimming text and upper-casing the state", () => {
    expect(OnboardAgentRequest.parse(valid)).toEqual({
      name: "Riley Agent",
      email: "agent@brokerflow.example",
      officeId: valid.officeId,
      license: { state: "TX", number: "TX-0612345", expiresOn: "2028-06-30" },
    });
  });

  test("reports each problem on its field, with the license fields dotted", () => {
    expect(fieldsOf(OnboardAgentRequest, { name: " ", email: "riley", officeId: "", license: { state: "Texas", number: "TX 1", expiresOn: "30/06/2028" } })).toEqual({
      name: "Enter the agent's name.",
      email: "Enter a valid email address.",
      officeId: "Choose one of the offices.",
      "license.state": "Use the two-letter state code, e.g. TX.",
      "license.number": "Use up to 30 letters, digits and dashes.",
      "license.expiresOn": "Enter the expiry date as a date (YYYY-MM-DD).",
    });
    expect(fieldsOf(OnboardAgentRequest, { ...valid, name: "x".repeat(101) })).toEqual({ name: "Use at most 100 characters." });
  });

  test("a license on its own uses undotted fields", () => {
    expect(fieldsOf(LicenseInput, { state: "T", number: "", expiresOn: "" })).toEqual({
      state: "Use the two-letter state code, e.g. TX.",
      number: "Use up to 30 letters, digits and dashes.",
      expiresOn: "Enter the expiry date as a date (YYYY-MM-DD).",
    });
  });
});

describe("other agent schemas", () => {
  test("a rejection needs a reason of 1 to 500 characters", () => {
    expect(RejectLicenseRequest.parse({ reason: "  Number does not match " })).toEqual({ reason: "Number does not match" });
    expect(fieldsOf(RejectLicenseRequest, { reason: " " })).toEqual({ reason: "Give a reason." });
    expect(fieldsOf(RejectLicenseRequest, {})).toEqual({ reason: "Give a reason." });
    expect(fieldsOf(RejectLicenseRequest, { reason: "x".repeat(501) })).toEqual({ reason: "Use at most 500 characters." });
  });

  test("the agent filter reads the query string", () => {
    expect(AgentFilter.parse({ status: "active", q: " riley ", page: "2" })).toEqual({ status: "active", q: "riley", page: 2, pageSize: 20 });
    expect(AgentFilter.parse({ q: "  " })).toEqual({ page: 1, pageSize: 20 });
    expect(AgentFilter.safeParse({ status: "retired" }).success).toBe(false);
  });

  test("an agent response carries the office, the license and mayList", () => {
    const agent = {
      id: "a-1",
      name: "Riley Agent",
      email: "agent@brokerflow.example",
      office: { id: "o-1", name: "Downtown", region: "Central" },
      status: "active",
      license: { state: "TX", number: "TX-1", expiresOn: "2028-06-30", status: "verified", decidedBy: "u-broker", decidedAt: "2027-01-06T10:00:00Z" },
      createdAt: "2027-01-05T09:00:00Z",
      mayList: true,
    };
    expect(Agent.parse(agent)).toEqual(agent);
    expect(Agent.safeParse({ ...agent, status: "suspended" }).success).toBe(false);
  });
});
