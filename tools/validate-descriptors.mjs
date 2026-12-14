#!/usr/bin/env node
// Validates every services/*/service.yaml, apps/*/service.yaml and platform/gateway/service.yaml against
// deploy/descriptors/service-descriptor.schema.json, plus cross-file rules.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(readFileSync(join(root, "deploy/descriptors/service-descriptor.schema.json"), "utf8"));
const validate = new Ajv2020({ allErrors: true, strict: true, strictRequired: false }).compile(schema);

/** Schema errors plus rules JSON Schema cannot express, as readable strings. */
export function validateDescriptor(doc) {
  const errors = validate(doc)
    ? []
    : validate.errors.map((e) => {
        const extra = e.params?.additionalProperty ?? e.params?.missingProperty ?? "";
        return `${e.instancePath || "/"} ${e.message}${extra ? ` (${extra})` : ""}`;
      });
  const env = new Set(doc?.spec?.env ?? []);
  for (const secret of doc?.spec?.secrets ?? []) {
    if (!env.has(secret)) errors.push(`/spec/secrets ${secret} is not listed in spec.env`);
  }
  return errors;
}

/** Folders that hold one deployable each: every child of apps/ and services/, plus the gateway. */
const SINGLE_DESCRIPTORS = ["platform/gateway/service.yaml"];

export function findDescriptors() {
  const grouped = ["apps", "services"].flatMap((group) => {
    const dir = join(root, group);
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(dir, d.name, "service.yaml")))
      .map((d) => join(dir, d.name, "service.yaml"));
  });
  const single = SINGLE_DESCRIPTORS.map((p) => join(root, p)).filter((p) => existsSync(p));
  return [...grouped, ...single];
}

/** Validates files (or pre-parsed {file, doc} entries) and checks names and ports across them. */
export function validateAll(files, parsed = files.map((file) => ({ file, doc: parse(readFileSync(file, "utf8")) }))) {
  const errors = [];
  const ports = new Map();
  for (const { file, doc } of parsed) {
    const where = relative(root, file).replaceAll("\\", "/") || file;
    for (const e of validateDescriptor(doc)) errors.push(`${where}: ${e}`);
    const folder = basename(dirname(file));
    if (doc?.metadata?.name && doc.metadata.name !== folder) {
      errors.push(`${where}: metadata.name "${doc.metadata.name}" must match its folder "${folder}"`);
    }
    const port = doc?.spec?.port;
    if (port !== undefined) {
      if (ports.has(port)) errors.push(`${where}: port ${port} is also used by ${ports.get(port)}`);
      else ports.set(port, where);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = findDescriptors();
  const errors = validateAll(files);
  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  console.log(`${files.length} service descriptors are valid.`);
}
