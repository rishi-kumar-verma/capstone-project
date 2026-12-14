import { describe, expect, it } from "@jest/globals";
import { compareIdl, errorsOnly, type ThriftField, type ThriftJson } from "./compat.js";

const field = (key: number, name: string, typeId = "string", required = "optional", type?: unknown): ThriftField => ({
  key,
  name,
  typeId,
  required,
  ...(type ? { type } : {}),
});

function idl(over: Partial<ThriftJson> = {}): ThriftJson {
  return {
    name: "sample",
    enums: [{ name: "Color", members: [{ name: "RED", value: 1 }, { name: "BLUE", value: 2 }] }],
    structs: [{ name: "Thing", isException: false, fields: [field(1, "id", "string", "required"), field(2, "note")] }],
    services: [
      {
        name: "ThingService",
        functions: [
          {
            name: "get",
            returnTypeId: "struct",
            returnType: { typeId: "struct", class: "Thing" },
            arguments: [field(1, "id", "string", "req_out")],
            exceptions: [field(1, "missing", "exception", "req_out", { typeId: "exception", class: "NotFound" })],
          },
        ],
      },
    ],
    ...over,
  };
}

const rules = (before: ThriftJson, after: ThriftJson) => compareIdl(before, after).map((v) => `${v.rule}@${v.path}`);

describe("compareIdl", () => {
  it("accepts an identical IDL", () => {
    expect(compareIdl(idl(), idl())).toEqual([]);
  });

  it("accepts additions: optional fields, enum values, methods, types", () => {
    const after = idl();
    after.structs[0]!.fields.push(field(3, "extra"));
    after.structs.push({ name: "New", isException: false, fields: [field(1, "x", "string", "required")] });
    after.enums[0]!.members.push({ name: "GREEN", value: 3 });
    after.services[0]!.functions.push({ name: "list", returnTypeId: "list", arguments: [], exceptions: [] });
    expect(compareIdl(idl(), after)).toEqual([]);
  });

  it("removed-field", () => {
    const after = idl();
    after.structs[0]!.fields.pop();
    expect(rules(idl(), after)).toEqual(["removed-field@Thing.2:note"]);
  });

  it("field-type-changed", () => {
    const after = idl();
    after.structs[0]!.fields[1] = field(2, "note", "i32");
    expect(rules(idl(), after)).toEqual(["field-type-changed@Thing.2:note"]);
  });

  it("made-required", () => {
    const after = idl();
    after.structs[0]!.fields[1] = field(2, "note", "string", "required");
    expect(rules(idl(), after)).toEqual(["made-required@Thing.2:note"]);
  });

  it("new-required-field", () => {
    const after = idl();
    after.structs[0]!.fields.push(field(3, "must", "string", "required"));
    expect(rules(idl(), after)).toEqual(["new-required-field@Thing.3:must"]);
  });

  it("removed-type for structs and enums", () => {
    expect(rules(idl(), idl({ structs: [], enums: [] }))).toEqual(["removed-type@Thing", "removed-type@Color"]);
  });

  it("removed-enum-value and renumbered-enum-value", () => {
    const after = idl({ enums: [{ name: "Color", members: [{ name: "RED", value: 5 }] }] });
    expect(rules(idl(), after)).toEqual(["renumbered-enum-value@Color.RED", "removed-enum-value@Color.BLUE"]);
  });

  it("removed-service and removed-method", () => {
    expect(rules(idl(), idl({ services: [] }))).toEqual(["removed-service@ThingService"]);
    const after = idl();
    after.services[0]!.functions = [];
    expect(rules(idl(), after)).toEqual(["removed-method@ThingService.get"]);
  });

  it("argument-changed when an argument is removed or retyped", () => {
    const removed = idl();
    removed.services[0]!.functions[0]!.arguments = [];
    expect(rules(idl(), removed)).toEqual(["argument-changed@ThingService.get(1:id)"]);
    const retyped = idl();
    retyped.services[0]!.functions[0]!.arguments = [field(1, "id", "i64", "req_out")];
    expect(rules(idl(), retyped)).toEqual(["argument-changed@ThingService.get(1:id)"]);
  });

  it("return-changed", () => {
    const after = idl();
    after.services[0]!.functions[0]!.returnTypeId = "string";
    delete after.services[0]!.functions[0]!.returnType;
    expect(rules(idl(), after)).toEqual(["return-changed@ThingService.get"]);
  });

  it("allows adding or removing declared exceptions", () => {
    const after = idl();
    after.services[0]!.functions[0]!.exceptions = [];
    expect(compareIdl(idl(), after)).toEqual([]);
  });

  it("a field rename (same key and type) is only a warning", () => {
    const after = idl();
    after.structs[0]!.fields[1] = field(2, "comment");
    const found = compareIdl(idl(), after, "sample.thrift");
    expect(found).toEqual([
      { file: "sample.thrift", path: "Thing.2:note", rule: "renamed-field", detail: "renamed to comment", level: "warning" },
    ]);
    expect(errorsOnly(found)).toEqual([]);
  });
});
