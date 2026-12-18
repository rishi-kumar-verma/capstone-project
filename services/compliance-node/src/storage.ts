// Document files live in MinIO (S3-compatible); their metadata lives in Postgres.
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { Client } from "minio";
import { createFolderStorage } from "./folder-storage.js";

export interface DocumentStorageOptions {
  endPoint: string;
  port: number;
  useSSL: boolean;
  accessKey: string;
  secretKey: string;
  bucket: string;
}

export interface DocumentStorage {
  bucket: string;
  /** Resolves when the store answers and the documents bucket exists. */
  check(): Promise<void>;
  put(key: string, content: Buffer, contentType: string): Promise<void>;
  /** The whole object; rejects when there is none under the key. */
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

type Env = Record<string, string | undefined>;

function required(env: Env, key: string): string {
  const value = env[key];
  if (!value) throw new Error(`${key} is required`);
  return value;
}

export function storageOptionsFromEnv(env: Env): DocumentStorageOptions {
  return {
    endPoint: required(env, "MINIO_ENDPOINT"),
    port: Number(env.MINIO_PORT ?? 9000),
    useSSL: env.MINIO_USE_SSL === "true",
    accessKey: required(env, "MINIO_ACCESS_KEY"),
    secretKey: required(env, "MINIO_SECRET_KEY"),
    bucket: env.DOCUMENTS_BUCKET ?? "brokerflow-documents",
  };
}

/** A folder when DOCUMENTS_DIR is set (running without containers, ADR-012); MinIO otherwise. */
export function documentStorageFromEnv(env: Env): DocumentStorage {
  return env.DOCUMENTS_DIR ? createFolderStorage(env.DOCUMENTS_DIR) : createDocumentStorage(storageOptionsFromEnv(env));
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`object store did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function createDocumentStorage(
  options: DocumentStorageOptions,
  { timeoutMs = 3000, fileTimeoutMs = 15_000 }: { timeoutMs?: number; fileTimeoutMs?: number } = {},
): DocumentStorage {
  const { bucket, ...connection } = options;
  // Region is fixed so bucketExists makes one request instead of looking the region up first.
  const client = new Client({ ...connection, region: "us-east-1" });
  return {
    bucket,
    async check() {
      if (!(await withTimeout(client.bucketExists(bucket), timeoutMs))) {
        throw new Error(`bucket "${bucket}" does not exist`);
      }
    },
    async put(key, content, contentType) {
      await withTimeout(client.putObject(bucket, key, content, content.length, { "Content-Type": contentType }), fileTimeoutMs);
    },
    async get(key) {
      let stream: Readable | undefined;
      let gaveUp = false;
      const read = async () => {
        stream = await client.getObject(bucket, key);
        if (gaveUp) {
          // The call has already failed; drop this late answer without reading it.
          stream.destroy();
          throw new Error("object store answered after the time limit");
        }
        return buffer(stream);
      };
      return withTimeout(read(), fileTimeoutMs).catch((err: unknown) => {
        gaveUp = true;
        stream?.destroy();
        throw err;
      });
    },
    async remove(key) {
      await withTimeout(client.removeObject(bucket, key), fileTimeoutMs);
    },
  };
}
