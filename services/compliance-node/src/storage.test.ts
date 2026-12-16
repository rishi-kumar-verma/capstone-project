import { randomBytes } from "node:crypto";
import { createServer, type AddressInfo, type Socket } from "node:net";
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

describe("document storage, unreachable store", () => {
  const options = { endPoint: "127.0.0.1", port: 1, useSSL: false, accessKey: "a", secretKey: "s", bucket: "documents" };

  it("fails every call within the timeout", async () => {
    const storage = createDocumentStorage(options, { timeoutMs: 2000, fileTimeoutMs: 2000 });
    await expect(storage.check()).rejects.toThrow(/ECONNREFUSED/);
    await expect(storage.put("a", Buffer.from("x"), "application/pdf")).rejects.toThrow(/ECONNREFUSED/);
    await expect(storage.get("a")).rejects.toThrow(/ECONNREFUSED/);
    await expect(storage.remove("a")).rejects.toThrow(/ECONNREFUSED/);
  });

  it("gives up on a store that accepts the connection and never answers", async () => {
    const sockets: Socket[] = [];
    const silent = createServer((socket) => void sockets.push(socket)).listen(0, "127.0.0.1");
    await new Promise((resolve) => silent.once("listening", resolve));
    try {
      const storage = createDocumentStorage({ ...options, port: (silent.address() as AddressInfo).port }, { fileTimeoutMs: 100 });
      await expect(storage.put("a", Buffer.from("x"), "application/pdf")).rejects.toThrow("object store did not answer within 100 ms");
    } finally {
      for (const socket of sockets) socket.destroy();
      silent.close();
    }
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

  it("stores a 10 MB file with its type, reads it back unchanged, and removes it", async () => {
    const storage = createDocumentStorage({ ...options(), bucket: "brokerflow-documents" });
    const content = randomBytes(10 * 1024 * 1024);
    await storage.put("transactions/t-1/d-1", content, "application/pdf");
    expect((await storage.get("transactions/t-1/d-1")).equals(content)).toBe(true);
    const { metaData } = await new Client(options()).statObject("brokerflow-documents", "transactions/t-1/d-1");
    expect(metaData["content-type"]).toBe("application/pdf");

    await storage.remove("transactions/t-1/d-1");
    await expect(storage.get("transactions/t-1/d-1")).rejects.toThrow();
  });

  it("fails when the credentials are wrong", async () => {
    const storage = createDocumentStorage({ ...options(), secretKey: "wrong-secret-key", bucket: "brokerflow-documents" });
    await expect(storage.check()).rejects.toThrow();
  });
});
