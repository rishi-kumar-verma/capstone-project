import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findDescriptors, validateAll, validateDescriptor } from "./validate-descriptors.mjs";

const valid = {
  apiVersion: "brokerflow.platform/v1",
  kind: "ServiceDescriptor",
  metadata: { name: "transaction-go", owner: "transactions", tier: "domain" },
  spec: {
    image: "brokerflow/transaction-go",
    language: "go",
    port: 9101,
    protocol: "thrift-http",
    thrift: { service: "TransactionService", idl: "contracts/thrift/transaction.thrift" },
    health: { liveness: "/healthz", readiness: "/readyz" },
    datastore: { kind: "postgres", schema: "transactions" },
    env: ["DATABASE_URL"],
    secrets: ["DATABASE_URL"],
    resources: { cpu: "250m", memory: "256Mi" },
    routes: [],
  },
};

const clone = () => structuredClone(valid);

describe("validateDescriptor", () => {
  it("accepts a complete descriptor", () => {
    assert.deepEqual(validateDescriptor(valid), []);
  });

  it("lets any unit declare Redis and object storage, but domain services still need their schema", () => {
    const withStores = clone();
    withStores.spec.datastore = { kind: "postgres", schema: "compliance", objectStorage: { bucket: "brokerflow-documents" } };
    assert.deepEqual(validateDescriptor(withStores), []);

    const edge = clone();
    edge.metadata.tier = "edge";
    edge.spec.protocol = "http";
    delete edge.spec.thrift;
    edge.spec.datastore = { redis: { purpose: "sessions" } };
    assert.deepEqual(validateDescriptor(edge), []);

    const domainWithoutSchema = clone();
    domainWithoutSchema.spec.datastore = { redis: { purpose: "cache" } };
    assert.match(validateDescriptor(domainWithoutSchema).join("\n"), /must have required property 'schema'/);

    const badBucket = clone();
    badBucket.spec.datastore.objectStorage = { bucket: "Bad_Bucket" };
    assert.match(validateDescriptor(badBucket).join("\n"), /bucket must match pattern/);
  });

  it("rejects a descriptor without spec.port", () => {
    const doc = clone();
    delete doc.spec.port;
    assert.match(validateDescriptor(doc).join("\n"), /port/);
  });

  it("requires thrift details for thrift-http services", () => {
    const doc = clone();
    delete doc.spec.thrift;
    assert.match(validateDescriptor(doc).join("\n"), /thrift/);
  });

  it("requires secrets to be declared env vars", () => {
    const doc = clone();
    doc.spec.secrets = ["JWT_SECRET"];
    assert.match(validateDescriptor(doc).join("\n"), /JWT_SECRET/);
  });

  it("rejects unknown fields and bad resource units", () => {
    const doc = clone();
    doc.spec.replicas = 3;
    doc.spec.resources.memory = "256MB";
    const errors = validateDescriptor(doc).join("\n");
    assert.match(errors, /replicas/);
    assert.match(errors, /memory/);
  });
});

describe("committed descriptors", () => {
  it("finds one per service and app, and all pass", () => {
    const files = findDescriptors();
    assert.equal(files.length, 8); // six services, the gateway and the web server
    assert.deepEqual(validateAll(files), []);
  });

  it("flags duplicate ports and names that do not match the folder", () => {
    const docs = [
      { file: "services/a/service.yaml", doc: { ...clone(), metadata: { ...valid.metadata, name: "a" } } },
      { file: "services/b/service.yaml", doc: { ...clone(), metadata: { ...valid.metadata, name: "not-b" } } },
    ];
    const errors = validateAll([], docs).join("\n");
    assert.match(errors, /port 9101 is also used/);
    assert.match(errors, /must match its folder/);
  });
});
