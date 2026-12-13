// The conformance call plan: every function of every service in the IDL, with arguments built from
// their types. Required and default-requiredness struct fields are filled recursively, as a generated
// client writes them (a strict server rejects a struct missing a required field before the handler
// runs); optional fields stay unset.
import * as generated from "@brokerflow/contracts";
import type { ThriftField, ThriftFunction, ThriftJson } from "./compat.js";

/** Where each IDL module's service answers inside the compose network. */
export const TARGETS: Record<string, string> = {
  transaction: process.env.TRANSACTION_GO_URL ?? "http://transaction-go:9101/thrift",
  compliance: process.env.COMPLIANCE_NODE_URL ?? "http://compliance-node:9102/thrift",
  partner: process.env.PARTNER_PYTHON_URL ?? "http://partner-python:9103/thrift",
  commission: process.env.COMMISSION_NODE_URL ?? "http://commission-node:9104/thrift",
  backoffice: process.env.BACKOFFICE_GO_URL ?? "http://backoffice-go:9105/thrift",
  property: process.env.PROPERTY_GO_URL ?? "http://property-go:9106/thrift",
};

type Ctor = new (args?: Record<string, unknown>) => object;
const modules = generated as unknown as Record<string, Record<string, Ctor> & Ctor>;

/** IDL JSON keyed by module name ("transaction", "common"). */
export type Idl = Map<string, ThriftJson>;

interface TypeRef {
  typeId: string;
  type?: unknown;
}

export interface PlannedCall {
  module: string;
  url: string;
  service: string;
  method: string;
  args: unknown[];
  /** The exceptions the function declares (IDL class name and generated class): these conform. */
  declared: { name: string; cls: Ctor }[];
}

/** Splits "common.RequestContext" into ["common", "RequestContext"]; a bare name is in `module`. */
function qualify(module: string, name: string): [string, string] {
  const at = name.indexOf(".");
  return at < 0 ? [module, name] : [name.slice(0, at), name.slice(at + 1)];
}

function generatedClass(module: string, name: string): Ctor {
  const cls = modules[module]?.[name];
  if (typeof cls !== "function") throw new Error(`no generated class ${module}.${name}`);
  return cls;
}

/** A minimal valid value of a Thrift type. */
export function valueFor(idl: Idl, module: string, ref: TypeRef): unknown {
  const type = (ref.type ?? {}) as { class?: string };
  switch (ref.typeId) {
    case "string":
      return "";
    case "binary":
      return Buffer.alloc(0);
    case "bool":
      return false;
    case "byte":
    case "i8":
    case "i16":
    case "i32":
    case "i64":
    case "double":
      return 0;
    case "list":
    case "set":
      return [];
    case "map":
      return {};
    case "enum": {
      const [mod, name] = qualify(module, type.class!);
      const members = idl.get(mod)?.enums.find((e) => e.name === name)?.members;
      if (!members?.length) throw new Error(`unknown enum ${mod}.${name}`);
      return members[0]!.value;
    }
    case "struct":
    case "union":
    case "exception":
      return buildStruct(idl, module, type.class!);
    default:
      throw new Error(`no value for Thrift type ${ref.typeId}`);
  }
}

/** An instance of a generated struct with every required and default field set. */
export function buildStruct(idl: Idl, module: string, name: string): object {
  const [mod, struct] = qualify(module, name);
  const def = idl.get(mod)?.structs.find((s) => s.name === struct);
  if (!def) throw new Error(`unknown struct ${mod}.${struct}`);
  const args: Record<string, unknown> = {};
  for (const field of def.fields) {
    if (field.required !== "optional") args[field.name] = valueFor(idl, mod, field);
  }
  return new (generatedClass(mod, struct))(args);
}

/** Own functions plus inherited ones ("extends": "common.HealthService"), each with its defining module. */
function functionsOf(idl: Idl, module: string, service: string): { module: string; fn: ThriftFunction }[] {
  const def = idl.get(module)?.services.find((s) => s.name === service);
  if (!def) throw new Error(`unknown service ${module}.${service}`);
  const inherited = def.extends ? functionsOf(idl, ...qualify(module, def.extends)) : [];
  return [...inherited, ...def.functions.map((fn) => ({ module, fn }))];
}

function declaredException(module: string, field: ThriftField) {
  const name = (field.type as { class: string }).class;
  return { name, cls: generatedClass(...qualify(module, name)) };
}

/** Every function of every concrete service, ready to call. Throws if a module has no target. */
export function buildPlan(idl: Idl, targets: Record<string, string> = TARGETS): PlannedCall[] {
  const calls: PlannedCall[] = [];
  for (const [module, json] of idl) {
    for (const service of json.services) {
      if (module === "common") continue; // HealthService is inherited by every service, called through each.
      const url = targets[module];
      if (!url) throw new Error(`no conformance target for ${module}.${service.name}`);
      for (const { module: owner, fn } of functionsOf(idl, module, service.name)) {
        calls.push({
          module,
          url,
          service: service.name,
          method: fn.name,
          args: fn.arguments.map((arg) => valueFor(idl, owner, arg)),
          declared: fn.exceptions.map((e) => declaredException(owner, e)),
        });
      }
    }
  }
  return calls;
}

/** The generated service module (Client and Processor) for a service name. */
export const serviceModule = (service: string) => modules[service] as unknown as { Client: unknown };
