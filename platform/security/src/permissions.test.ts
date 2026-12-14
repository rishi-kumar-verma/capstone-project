import { describe, expect, test } from "@jest/globals";
import matrix from "./permissions.json" with { type: "json" };
import { isRole, PERMISSIONS, permissionsFor, ROLES, scopeFor } from "./permissions.js";

describe("permission matrix", () => {
  test("agents read only their own transactions; everyone else reads all", () => {
    expect(scopeFor("agent", "transaction:read")).toBe("own");
    for (const role of ROLES.filter((r) => r !== "agent")) {
      expect(scopeFor(role, "transaction:read")).toBe("all");
    }
  });

  test("coordinators and agents create transactions, agents only for themselves", () => {
    expect(scopeFor("coordinator", "transaction:create")).toBe("all");
    expect(scopeFor("agent", "transaction:create")).toBe("own");
    expect(scopeFor("finance", "transaction:create")).toBeUndefined();
  });

  test("only coordinators complete milestones", () => {
    expect(scopeFor("coordinator", "milestone:complete")).toBe("all");
    for (const role of ROLES.filter((r) => r !== "coordinator")) {
      expect(scopeFor(role, "milestone:complete")).toBeUndefined();
    }
  });

  test("system health is for office managers, managing brokers and admins", () => {
    const allowed = ROLES.filter((role) => "system:health" in permissionsFor(role));
    expect(allowed).toEqual(["office_manager", "managing_broker", "admin"]);
  });

  test("permissionsFor lists exactly the granted permissions with their scopes", () => {
    expect(permissionsFor("agent")).toEqual({ "transaction:read": "own", "transaction:create": "own" });
    expect(permissionsFor("compliance")).toEqual({ "transaction:read": "all", "audit:read": "all" });
  });

  test("the data only names known roles and scopes", () => {
    for (const permission of PERMISSIONS) {
      for (const [role, scope] of Object.entries(matrix[permission])) {
        expect(ROLES).toContain(role);
        expect(["all", "own"]).toContain(scope);
      }
    }
  });

  test("inherited object properties are never a scope", () => {
    for (const role of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(scopeFor(role as never, "transaction:read")).toBeUndefined();
    }
  });

  test("isRole accepts the seven roles only", () => {
    expect(ROLES).toHaveLength(7);
    expect(isRole("managing_broker")).toBe(true);
    expect(isRole("superuser")).toBe(false);
    expect(isRole(undefined)).toBe(false);
  });
});
