import { describe, expect, it } from "@jest/globals";
import { common, transaction } from "@brokerflow/contracts";
import { buildPlan, buildStruct, serviceModule, TARGETS, valueFor, type Idl } from "./plan.js";
import { currentIdl } from "./idl.js";

const idl: Idl = new Map([...currentIdl()].map(([file, json]) => [file.replace(/\.json$/, ""), json]));

describe("conformance call plan", () => {
  const plan = buildPlan(idl);

  it("calls every function of every service, inherited health included", () => {
    const expected = [...idl]
      .filter(([module]) => module !== "common")
      .flatMap(([, json]) => json.services.map((s) => s.functions.length + 1));
    expect(plan).toHaveLength(expected.reduce((a, b) => a + b, 0));
    expect(new Set(plan.map((c) => c.module))).toEqual(new Set(Object.keys(TARGETS)));
    for (const module of Object.keys(TARGETS)) {
      expect(plan.filter((c) => c.module === module && c.method === "health")).toHaveLength(1);
    }
  });

  it("builds arguments as generated instances with required fields set", () => {
    const create = plan.find((c) => c.method === "createTransaction")!;
    expect(create.url).toBe(TARGETS.transaction);
    const [rc, req] = create.args as [InstanceType<typeof common.RequestContext>, InstanceType<typeof transaction.CreateTransactionRequest>];
    expect(rc).toBeInstanceOf(common.RequestContext);
    expect(rc).toMatchObject({ requestId: "", userId: "", role: "" });
    expect(rc.scope).toBeNull();
    expect(req).toBeInstanceOf(transaction.CreateTransactionRequest);
    expect(req.parties).toEqual([]);
    expect(create.declared).toEqual([
      { name: "common.ValidationError", cls: common.ValidationError },
      { name: "common.Conflict", cls: common.Conflict },
    ]);
  });

  it("finds a generated client for every planned service", () => {
    for (const call of plan) expect(typeof serviceModule(call.service).Client).toBe("function");
  });

  it("fills scalars, enums and nested structs", () => {
    expect(valueFor(idl, "transaction", { typeId: "bool" })).toBe(false);
    expect(valueFor(idl, "transaction", { typeId: "binary" })).toEqual(Buffer.alloc(0));
    expect(valueFor(idl, "transaction", { typeId: "map" })).toEqual({});
    expect(valueFor(idl, "transaction", { typeId: "enum", type: { typeId: "enum", class: "PartyRole" } })).toBe(1);
    expect(buildStruct(idl, "transaction", "Party")).toMatchObject({ role: 1, name: "" });
  });

  it("reports what it cannot build", () => {
    expect(() => valueFor(idl, "transaction", { typeId: "void" })).toThrow("no value for Thrift type void");
    expect(() => valueFor(idl, "transaction", { typeId: "enum", type: { class: "Nope" } })).toThrow("unknown enum");
    expect(() => buildStruct(idl, "transaction", "Nope")).toThrow("unknown struct transaction.Nope");
    expect(() => buildPlan(idl, {})).toThrow("no conformance target for");
  });
});
