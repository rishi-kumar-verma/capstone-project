// Document files live in MinIO (S3-compatible); their metadata lives in Postgres.
import { Client } from "minio";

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

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`object store did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export function createDocumentStorage(
  options: DocumentStorageOptions,
  { timeoutMs = 3000 }: { timeoutMs?: number } = {},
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
  };
}
