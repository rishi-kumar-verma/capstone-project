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

  test("partner tasks are read by four roles and managed by coordinators", () => {
    const readers = ROLES.filter((role) => "partner:read" in permissionsFor(role));
    expect(readers).toEqual(["coordinator", "office_manager", "managing_broker", "admin"]);
    for (const role of readers) expect(scopeFor(role, "partner:read")).toBe("all");
    expect(scopeFor("coordinator", "partner:manage")).toBe("all");
    for (const role of ROLES.filter((r) => r !== "coordinator")) {
      expect(scopeFor(role, "partner:manage")).toBeUndefined();
    }
  });

  test("commissions: read by finance, brokers, admins and (own) agents; prepared by finance; approved and planned by managing brokers", () => {
    expect(ROLES.filter((r) => scopeFor(r, "commission:read"))).toEqual(["finance", "managing_broker", "agent", "admin"]);
    expect(scopeFor("agent", "commission:read")).toBe("own");
    for (const role of ["finance", "managing_broker", "admin"] as const) expect(scopeFor(role, "commission:read")).toBe("all");
    expect(ROLES.filter((r) => scopeFor(r, "commission:prepare"))).toEqual(["finance"]);
    expect(ROLES.filter((r) => scopeFor(r, "commission:approve"))).toEqual(["managing_broker"]);
    expect(ROLES.filter((r) => scopeFor(r, "commission:plans"))).toEqual(["managing_broker"]);
    expect(scopeFor("coordinator", "commission:read")).toBeUndefined();
  });

  test("system health is for office managers, managing brokers and admins", () => {
    const allowed = ROLES.filter((role) => "system:health" in permissionsFor(role));
    expect(allowed).toEqual(["office_manager", "managing_broker", "admin"]);
  });

  test("permissionsFor lists exactly the granted permissions with their scopes", () => {
    expect(permissionsFor("agent")).toEqual({
      "transaction:read": "own",
      "transaction:create": "own",
      "listing:read": "own",
      "listing:write": "own",
      "document:upload": "own",
      "commission:read": "own",
    });
    expect(permissionsFor("compliance")).toEqual({ "transaction:read": "all", "audit:read": "all", "compliance:review": "all" });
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

  test("office managers onboard agents and managing brokers verify licenses, never the same role", () => {
    const onboard = ROLES.filter((role) => scopeFor(role, "agent:onboard"));
    const verify = ROLES.filter((role) => scopeFor(role, "license:verify"));
    expect(onboard).toEqual(["office_manager"]);
    expect(verify).toEqual(["managing_broker"]);
  });

  test("admins read agents and listings but change nothing", () => {
    expect(scopeFor("admin", "agent:read")).toBe("all");
    expect(scopeFor("admin", "listing:read")).toBe("all");
    for (const permission of ["agent:onboard", "license:verify", "listing:write"] as const) {
      expect(scopeFor("admin", permission)).toBeUndefined();
    }
  });

  test("agents read and write only their own listings", () => {
    expect(scopeFor("agent", "listing:read")).toBe("own");
    expect(scopeFor("agent", "listing:write")).toBe("own");
    expect(scopeFor("agent", "agent:read")).toBeUndefined();
  });
});

describe("documents", () => {
  const holders = (permission: "document:upload" | "checklist:manage" | "compliance:review") => ROLES.filter((role) => scopeFor(role, permission));

  test("coordinators upload anywhere, agents on their own transactions", () => {
    expect(holders("document:upload")).toEqual(["coordinator", "agent"]);
    expect(scopeFor("coordinator", "document:upload")).toBe("all");
    expect(scopeFor("agent", "document:upload")).toBe("own");
  });

  test("the reviewer neither uploads nor manages the checklist, and nobody else reviews", () => {
    expect(holders("checklist:manage")).toEqual(["coordinator"]);
    expect(holders("compliance:review")).toEqual(["compliance"]);
  });
});
