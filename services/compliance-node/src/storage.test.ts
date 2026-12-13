import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { Client } from "minio";
import { containersDisabled, startMinio, type StartedObjectStorage } from "@brokerflow/observability/testing";
import { createDocumentStorage, storageOptionsFromEnv } from "./storage.js";

describe("storageOptionsFromEnv", () => {
  it("reads MINIO_* and DOCUMENTS_BUCKET with defaults", () => {
    expect(storageOptionsFromEnv({ MINIO_ENDPOINT: "minio", MINIO_ACCESS_KEY: "a", MINIO_SECRET_KEY: "s" })).toEqual({
      endPoint: "minio",
      port: 9000,
      useSSL: false,
      accessKey: "a",
      secretKey: "s",
      bucket: "brokerflow-documents",
    });
    expect(
      storageOptionsFromEnv({
        MINIO_ENDPOINT: "s3.local",
        MINIO_PORT: "443",
        MINIO_USE_SSL: "true",
        MINIO_ACCESS_KEY: "a",
        MINIO_SECRET_KEY: "s",
        DOCUMENTS_BUCKET: "docs",
      }),
    ).toMatchObject({ port: 443, useSSL: true, bucket: "docs" });
  });

  it("requires the endpoint and the credentials", () => {
    expect(() => storageOptionsFromEnv({ MINIO_ACCESS_KEY: "a", MINIO_SECRET_KEY: "s" })).toThrow("MINIO_ENDPOINT");
    expect(() => storageOptionsFromEnv({ MINIO_ENDPOINT: "m", MINIO_SECRET_KEY: "s" })).toThrow("MINIO_ACCESS_KEY");
  });
});

describe("document storage check, unreachable store", () => {
  it("fails within the timeout", async () => {
    const storage = createDocumentStorage(
      { endPoint: "127.0.0.1", port: 1, useSSL: false, accessKey: "a", secretKey: "s", bucket: "b" },
      { timeoutMs: 2000 },
    );
    await expect(storage.check()).rejects.toThrow();
  });
});

(containersDisabled ? describe.skip : describe)("document storage check against MinIO", () => {
  let minio: StartedObjectStorage;
  const options = () => ({
    endPoint: minio.endPoint,
    port: minio.port,
    useSSL: false,
    accessKey: minio.accessKey,
    secretKey: minio.secretKey,
  });

  beforeAll(async () => {
    minio = await startMinio();
    await new Client(options()).makeBucket("brokerflow-documents");
  });
  afterAll(async () => {
    await minio?.stop();
  });

  it("passes when the bucket exists", async () => {
    await expect(createDocumentStorage({ ...options(), bucket: "brokerflow-documents" }).check()).resolves.toBeUndefined();
  });

  it("fails naming the bucket when it is missing", async () => {
    await expect(createDocumentStorage({ ...options(), bucket: "missing-bucket" }).check()).rejects.toThrow(
      'bucket "missing-bucket" does not exist',
    );
  });

  it("fails when the credentials are wrong", async () => {
    const storage = createDocumentStorage({ ...options(), secretKey: "wrong-secret-key", bucket: "brokerflow-documents" });
    await expect(storage.check()).rejects.toThrow();
  });
});
