// Wire-compatibility rules for Thrift IDL, applied to `thrift --gen json` output (contracts/json).
// A change that an older client or server could not read is a violation; a field rename is only a warning.

export interface ThriftField {
  key: number;
  name: string;
  typeId: string;
  type?: unknown;
  /** "required", "optional", or "req_out" (default requiredness). */
  required: string;
}
export interface ThriftStruct {
  name: string;
  isException: boolean;
  fields: ThriftField[];
}
export interface ThriftEnum {
  name: string;
  members: { name: string; value: number }[];
}
export interface ThriftFunction {
  name: string;
  returnTypeId: string;
  returnType?: unknown;
  arguments: ThriftField[];
  exceptions: ThriftField[];
}
export interface ThriftService {
  name: string;
  extends?: string;
  functions: ThriftFunction[];
}
export interface ThriftJson {
  name: string;
  enums: ThriftEnum[];
  structs: ThriftStruct[];
  services: ThriftService[];
}

export type Rule =
  | "removed-type"
  | "removed-field"
  | "field-type-changed"
  | "made-required"
  | "new-required-field"
  | "removed-enum-value"
  | "renumbered-enum-value"
  | "removed-service"
  | "removed-method"
  | "argument-changed"
  | "return-changed"
  | "renamed-field";

export interface Violation {
  file: string;
  path: string;
  rule: Rule;
  detail: string;
  /** Warnings (renamed-field) are wire-compatible and do not fail the check. */
  level: "error" | "warning";
}

const typeOf = (t: { typeId: string; type?: unknown }) => JSON.stringify({ typeId: t.typeId, type: t.type ?? null });
const returnOf = (f: ThriftFunction) => JSON.stringify({ typeId: f.returnTypeId, type: f.returnType ?? null });
const byName = <T extends { name: string }>(items: T[] = []) => new Map(items.map((i) => [i.name, i]));
const byKey = (fields: ThriftField[] = []) => new Map(fields.map((f) => [f.key, f]));

export function compareIdl(baseline: ThriftJson, current: ThriftJson, file = `${baseline.name}.thrift`): Violation[] {
  const out: Violation[] = [];
  const add = (path: string, rule: Rule, detail: string, level: Violation["level"] = "error") =>
    out.push({ file, path, rule, detail, level });

  const structs = byName(current.structs);
  for (const before of baseline.structs ?? []) {
    const after = structs.get(before.name);
    if (!after) {
      add(before.name, "removed-type", `${before.isException ? "exception" : "struct"} removed`);
      continue;
    }
    const fields = byKey(after.fields);
    for (const old of before.fields) {
      const path = `${before.name}.${old.key}:${old.name}`;
      const now = fields.get(old.key);
      if (!now) add(path, "removed-field", "field key removed");
      else if (typeOf(old) !== typeOf(now)) add(path, "field-type-changed", `${typeOf(old)} -> ${typeOf(now)}`);
      else {
        if (old.required !== "required" && now.required === "required") add(path, "made-required", `${old.required} -> required`);
        if (old.name !== now.name) add(path, "renamed-field", `renamed to ${now.name}`, "warning");
      }
    }
    const oldKeys = new Set(before.fields.map((f) => f.key));
    for (const added of after.fields) {
      if (!oldKeys.has(added.key) && added.required === "required") {
        add(`${before.name}.${added.key}:${added.name}`, "new-required-field", "new fields must be optional");
      }
    }
  }

  const enums = byName(current.enums);
  for (const before of baseline.enums ?? []) {
    const after = enums.get(before.name);
    if (!after) {
      add(before.name, "removed-type", "enum removed");
      continue;
    }
    const members = byName(after.members);
    for (const old of before.members) {
      const now = members.get(old.name);
      if (!now) add(`${before.name}.${old.name}`, "removed-enum-value", "enum value removed");
      else if (now.value !== old.value) add(`${before.name}.${old.name}`, "renumbered-enum-value", `${old.value} -> ${now.value}`);
    }
  }

  const services = byName(current.services);
  for (const before of baseline.services ?? []) {
    const after = services.get(before.name);
    if (!after) {
      add(before.name, "removed-service", "service removed");
      continue;
    }
    const functions = byName(after.functions);
    for (const old of before.functions) {
      const path = `${before.name}.${old.name}`;
      const now = functions.get(old.name);
      if (!now) {
        add(path, "removed-method", "method removed");
        continue;
      }
      if (returnOf(old) !== returnOf(now)) add(path, "return-changed", `${returnOf(old)} -> ${returnOf(now)}`);
      const args = byKey(now.arguments);
      for (const arg of old.arguments) {
        const next = args.get(arg.key);
        if (!next) add(`${path}(${arg.key}:${arg.name})`, "argument-changed", "argument removed");
        else if (typeOf(arg) !== typeOf(next)) add(`${path}(${arg.key}:${arg.name})`, "argument-changed", `${typeOf(arg)} -> ${typeOf(next)}`);
      }
      // Exceptions may be added or removed: an unknown exception reaches old clients as an application error.
    }
  }
  return out;
}

export const errorsOnly = (violations: Violation[]) => violations.filter((v) => v.level === "error");
